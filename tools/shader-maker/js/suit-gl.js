// Shader maker, the drawing side of the pretend suit.
//
// SM.suit.create(canvas) shows both fins side by side in one WebGL2 canvas, left
// then right, the way engine/renderer/renderer.py and shader_compiler.py put
// them on the suit. Time and values are not decided here: SM.suitState says what
// each fin gets on every frame. This file compiles the shader, feeds it and
// draws.
//
// What it takes over from the engine:
// - the vertex stage, with the width of the picture written into it as a number
// - plain shaders are drawn on a 96 sided disc, shaders that read prevFrame or
//   carry the text @events on the whole square
// - every texture is LINEAR and REPEAT with no mipmaps
// - pictures drawn out of sight are cleared to (0, 0, 0, 0), the canvas to black
// - resources take the texture units from 2 on in the order of the config
//   entry, prevFrame sits on unit 15 and swaps between two buffers per fin.
//   Unit 15 is not kept free: a fourteenth resource lands on it and loses it
//   to prevFrame, as on the suit.
// - a resource name on a plain number gets its unit number written into it
// - pictures go in with their bottom row first, colours and alpha untouched
// - mirror mode: the right fin is drawn once and shown on both sides
// - the @events pixel is read at the bottom left of the right fin
// - one frame is: everything out of sight, then the canvas, then the pixel
//
// Where it differs from the suit, on purpose:
// - Each fin is always drawn out of sight first and then copied to the canvas
//   with alpha 1. At render scale 1 that is the same picture as the suit's
//   straight draw, and a shader that writes alpha below 1 never lets the page
//   show through.
// - A file that can't be had gives a grey checker with its name on it. The suit
//   leaves that sampler without a texture. A sampler2D that has no resource at
//   all reads a checker that says "no picture". A picture or a video the
//   browser will not hand over, or one too big for the graphics card, counts
//   as a file that can't be had.
// - A built-in, a sum or bpm declared with the wrong type is left alone and
//   reported with the code wrongType. On the suit it makes the renderer throw
//   on every frame. A name only counts as a sum when the suit would add it up:
//   every part of it is a setting that holds one number. bpm only counts when
//   there is a bpm setting for a song to take over. A resource name on a
//   vector, a matrix or a list is reported the same way.
// - The sound texture holds half floats (R16F). The suit has R32F, which a
//   browser can only smooth with an extension.
// - One program serves both fins. Each fin still keeps its own table of uniform
//   values, as if it had its own program like on the suit.
// - A frame asked for at the same clock time as the last one is that frame drawn
//   again: prevFrame stays what it was, so a pause holds still.
// - A video plays at the speed of the clock and stops with it. On the suit it
//   just plays.
// - A uniform array is never fed.
// - A shader that reads a uniform block is turned down like one that does not
//   compile, with the code uniformBlock. The suit takes it, but nothing there
//   fills the block, and a browser does not draw such a program.
//
// More than the listed API, all of it optional:
//   create(canvas, {state, mirrorMode, glideSeconds, preserveDrawingBuffer})
//   suit.on('resources', fn)   a picture arrived or turned out to be missing
//   suit.on('error', fn)       something went wrong inside a frame
//   suit.check(source)         does it compile, as {ok, errors}. The picture stays
//   suit.inspect()             size, texture units, what the program uses, the
//                              wrongType errors as they stand right now, and
//                              for each resource whether its file was refused
//   suit.canvas
//   setProgram result: ok is true with wrongType entries in errors. Each sits
//       on the line of the declaration (0 when that can't be found) and also
//       carries uniform, declared and expected. While the picture is lost it
//       gives one error with the code lost.
//   frame event: size, drawn (how many fins the shader ran for), redraw, eventsRead
//   SM.suit.parseLog, uniformLines, discVertices, quadVertices, vertexSource,
//       blitSources
(function (root) {
    'use strict';

    if (typeof require === 'function' && !(root.SM && root.SM.engine)) { require('./core.js'); }
    if (typeof require === 'function' && !(root.SM && root.SM.suitState)) { require('./suit-state.js'); }
    var SM = root.SM = root.SM || {};

    SM.strings.add('en', {
        'suit.noWebgl': 'This browser has no WebGL2, so the fins can not be drawn.',
        'suit.lost': 'The graphics card dropped the picture, so the shader can not be checked right now. ' +
            'It can be checked again once the picture is back.',
        'suit.noReason': 'The shader does not work and the browser did not say why.',
        'suit.noCopy': 'The fins can not be put on the screen, the graphics card refuses the program for it. {log}',
        'suit.noLink': 'The shader does not work at a picture size of {size} pixels. {log}',
        'suit.noBlock': 'The shader keeps uniforms together in a block. Nothing on the suit fills a block, ' +
            'so the shader would get meaningless numbers out of it and the suit may even stop. ' +
            'Give each uniform a line of its own, like "uniform float speed".',
        'suit.wrongType.builtin': '{name} comes from the suit as {expected}, but here it is declared as {declared}. ' +
            'On the suit that stops both fins. Declare it as "uniform {expected} {name}".',
        'suit.wrongType.sum': '{name} is a running total the suit works out from the suit sliders, and it sends it as float. ' +
            'Here it is declared as {declared}. On the suit that stops both fins. Declare it as "uniform float {name}".',
        'suit.wrongType.bpm': 'bpm is the tempo, and a song takes it over with a float. ' +
            'Here it is declared as {declared}. On the suit that stops both fins as soon as a song plays. ' +
            'Declare it as "uniform float bpm".',
        'suit.wrongType.picture': '{name} gets a picture from the suit, but here it is declared as {declared}. ' +
            'On the suit that stops both fins. Declare it as "uniform sampler2D {name}".',
        'suit.noPicture': 'no picture'
    });

    var FIN = SM.engine.size;                           // 720, the side of one fin in pixels
    var FIRST_UNIT = SM.engine.firstResourceUnit;       // 2, units 0 and 1 belong to the transition on the suit
    var FEEDBACK_UNIT = SM.engine.feedbackUnit;         // 15
    var FEEDBACK_NAME = SM.engine.feedbackSampler;      // prevFrame
    var BUILTINS = SM.engine.builtins;
    var EVENTS_MARK = '@events';
    var DISC_SIDES = 96;
    var DISC_MARGIN = 2;            // pixels of a 720 fin that the disc reaches past the round screen
    var SOUND_WIDTH = 512;          // the sound texture is 512 wide and 2 high
    var MAX_STEP = 0.25;            // seconds. A tab that was in the background does not leap further
    var STAND_IN = 256;             // side of the picture shown for a file that is missing
    var CANVAS_AREA = 4096 * 4096;  // pixels a canvas can hold in every browser
    var FPS_WINDOW = 250;           // ms of frames behind one fps reading
    var FPS_READINGS = 4;           // the fps shown is the mean of this many readings

    // ---- small helpers

    // A table keyed by uniform or file names. No prototype, so any name is safe.
    function dict() { return Object.create(null); }

    function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    function isList(v) {
        return Array.isArray(v) || (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(v) && typeof v.length === 'number');
    }

    // ---- the GLSL this file brings along

    // The vertex stage the engine puts in front of every animation. The width of
    // the picture is written into it, so it is built again when the render scale
    // changes. v_fragCoord comes out in pixels of the picture, y up.
    function vertexSource(size) {
        return [
            '#version 300 es',
            'precision highp float;',
            'in vec2 in_position;',
            'out vec2 v_fragCoord;',
            'void main() {',
            '    gl_Position = vec4(in_position, 0.0, 1.0);',
            '    v_fragCoord = (in_position + 1.0) * 0.5 * ' + Math.trunc(size) + '.0;',
            '}',
            ''
        ].join('\n');
    }

    // The copy of a finished picture onto the canvas: one smooth read per pixel,
    // turned left to right when uFlip is 1. Alpha goes out as 1, the panels of the
    // suit have none.
    var BLIT_VERTEX = [
        '#version 300 es',
        'precision highp float;',
        'in vec2 in_position;',
        'uniform float uFlip;',
        'out vec2 vUv;',
        'void main() {',
        '    gl_Position = vec4(in_position, 0.0, 1.0);',
        '    vec2 uv = in_position * 0.5 + 0.5;',
        '    vUv = vec2(mix(uv.x, 1.0 - uv.x, uFlip), uv.y);',
        '}',
        ''
    ].join('\n');

    var BLIT_FRAGMENT = [
        '#version 300 es',
        'precision highp float;',
        'uniform highp sampler2D uPicture;',
        'in vec2 vUv;',
        'out vec4 outColour;',
        'void main() {',
        '    outColour = vec4(texture(uPicture, vUv).rgb, 1.0);',
        '}',
        ''
    ].join('\n');

    // ---- the two shapes a fin is drawn with, in clip units (the fin runs from -1 to 1)

    // The round screen as a 96 sided shape with a corner at 0 degrees. Its flat
    // sides touch a circle 2 pixels (of a 720 fin) wider than the screen, so
    // every pixel of the round edge is drawn and the corners of the square are
    // not. The corners come in an order that makes one triangle strip: the top
    // one, then one to its right and one to its left in turn, down to the bottom.
    function discVertices() {
        var radius = (1 + 2 * DISC_MARGIN / FIN) / Math.cos(Math.PI / DISC_SIDES);
        var out = new Float32Array(DISC_SIDES * 2), n = 0;
        var top = DISC_SIDES / 4;
        function corner(k) {
            var a = 2 * Math.PI * k / DISC_SIDES;
            out[n++] = radius * Math.cos(a);
            out[n++] = radius * Math.sin(a);
        }
        corner(top);
        for (var k = 1; k < DISC_SIDES / 2; k++) {
            corner(top - k);
            corner(top + k);
        }
        corner(top + DISC_SIDES / 2);
        return out;
    }

    // the whole square, as a strip
    function quadVertices() {
        return new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]);
    }

    // ---- compile errors

    // The lines "ERROR: 0:LINE: text" of a WebGL info log as {line, message}.
    // Text that names no line (a link error) comes back with line 0, and only
    // when no line of the log could be read.
    function parseLog(log) {
        var found = [], other = [];
        String(log === undefined || log === null ? '' : log).replace(/\u0000/g, '').split(/\r?\n/).forEach(function (raw) {
            var text = raw.trim();
            if (!text) { return; }
            var m = /^ERROR:\s*\d+:(\d+):\s*(.*)$/.exec(text);
            if (m) {
                found.push({ line: parseInt(m[1], 10), message: m[2].trim() || text });
            } else if (!/^WARNING:/.test(text)) {
                other.push(text.replace(/^ERROR:\s*/, ''));
            }
        });
        if (found.length) { return found; }
        return other.map(function (text) { return { line: 0, message: text }; });
    }

    // ---- where things are declared

    // The shader with its comments and its # lines blanked out, every line still
    // where it was. What a #define would write is not looked into.
    function plainCode(source) {
        function blank(m) { return m.replace(/[^\n]/g, ' '); }
        return String(source === undefined || source === null ? '' : source)
            .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, blank)
            .replace(/^[ \t]*#(?:[^\n\\]|\\(?:\r\n|[\s\S]))*/gm, blank);
    }

    function lineAt(text, offset) {
        var line = 1;
        for (var i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) { line += 1; }
        return line;
    }

    // The line each uniform of a shader is declared on, as {name: line}. A name
    // that comes out of a #define is not found, the caller says line 0 then.
    function uniformLines(source) {
        var text = plainCode(source), lines = dict();
        var declaration = /\buniform\b([^;{]*);/g, m;
        while ((m = declaration.exec(text)) !== null) {
            // the precision and the type come first, then one name or several
            var head = /^\s*(?:(?:highp|mediump|lowp)\s+)?[A-Za-z_]\w*\s+/.exec(m[1]);
            if (!head) { continue; }
            var rest = m[1].slice(head[0].length);
            var start = m.index + 'uniform'.length + head[0].length;
            var name = /([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*(?:,|$)/g, d;
            while ((d = name.exec(rest)) !== null) {
                if (lines[d[1]] === undefined) { lines[d[1]] = lineAt(text, start + d.index); }
            }
        }
        return lines;
    }

    // The lines on which a shader opens a uniform block. "uniform struct {" is
    // a plain uniform with a type of its own, not a block.
    function blockLines(source) {
        var text = plainCode(source), lines = [];
        var block = /\buniform\s+(?!struct\b)[A-Za-z_]\w*\s*\{/g, m;
        while ((m = block.exec(text)) !== null) { lines.push(lineAt(text, m.index)); }
        return lines;
    }

    // ---- GLSL types

    // GL type number -> {name, kind, count}. kind says which call uploads it:
    // f floats, i whole numbers and bools, u unsigned, m a matrix, s a sampler.
    function typeTable(gl) {
        var table = dict();
        function add(key, name, kind, count, call) {
            if (gl[key] !== undefined) { table[gl[key]] = { name: name, kind: kind, count: count, call: call }; }
        }
        add('FLOAT', 'float', 'f', 1, 'uniform1f');
        add('FLOAT_VEC2', 'vec2', 'f', 2, 'uniform2fv');
        add('FLOAT_VEC3', 'vec3', 'f', 3, 'uniform3fv');
        add('FLOAT_VEC4', 'vec4', 'f', 4, 'uniform4fv');
        add('INT', 'int', 'i', 1, 'uniform1i');
        add('INT_VEC2', 'ivec2', 'i', 2, 'uniform2iv');
        add('INT_VEC3', 'ivec3', 'i', 3, 'uniform3iv');
        add('INT_VEC4', 'ivec4', 'i', 4, 'uniform4iv');
        add('BOOL', 'bool', 'i', 1, 'uniform1i');
        add('BOOL_VEC2', 'bvec2', 'i', 2, 'uniform2iv');
        add('BOOL_VEC3', 'bvec3', 'i', 3, 'uniform3iv');
        add('BOOL_VEC4', 'bvec4', 'i', 4, 'uniform4iv');
        add('UNSIGNED_INT', 'uint', 'u', 1, 'uniform1ui');
        add('UNSIGNED_INT_VEC2', 'uvec2', 'u', 2, 'uniform2uiv');
        add('UNSIGNED_INT_VEC3', 'uvec3', 'u', 3, 'uniform3uiv');
        add('UNSIGNED_INT_VEC4', 'uvec4', 'u', 4, 'uniform4uiv');
        add('FLOAT_MAT2', 'mat2', 'm', 4, 'uniformMatrix2fv');
        add('FLOAT_MAT3', 'mat3', 'm', 9, 'uniformMatrix3fv');
        add('FLOAT_MAT4', 'mat4', 'm', 16, 'uniformMatrix4fv');
        add('FLOAT_MAT2x3', 'mat2x3', 'm', 6, 'uniformMatrix2x3fv');
        add('FLOAT_MAT2x4', 'mat2x4', 'm', 8, 'uniformMatrix2x4fv');
        add('FLOAT_MAT3x2', 'mat3x2', 'm', 6, 'uniformMatrix3x2fv');
        add('FLOAT_MAT3x4', 'mat3x4', 'm', 12, 'uniformMatrix3x4fv');
        add('FLOAT_MAT4x2', 'mat4x2', 'm', 8, 'uniformMatrix4x2fv');
        add('FLOAT_MAT4x3', 'mat4x3', 'm', 12, 'uniformMatrix4x3fv');
        ['SAMPLER_2D:sampler2D', 'SAMPLER_3D:sampler3D', 'SAMPLER_CUBE:samplerCube',
            'SAMPLER_2D_SHADOW:sampler2DShadow', 'SAMPLER_2D_ARRAY:sampler2DArray',
            'SAMPLER_2D_ARRAY_SHADOW:sampler2DArrayShadow', 'SAMPLER_CUBE_SHADOW:samplerCubeShadow',
            'INT_SAMPLER_2D:isampler2D', 'INT_SAMPLER_3D:isampler3D', 'INT_SAMPLER_CUBE:isamplerCube',
            'INT_SAMPLER_2D_ARRAY:isampler2DArray', 'UNSIGNED_INT_SAMPLER_2D:usampler2D',
            'UNSIGNED_INT_SAMPLER_3D:usampler3D', 'UNSIGNED_INT_SAMPLER_CUBE:usamplerCube',
            'UNSIGNED_INT_SAMPLER_2D_ARRAY:usampler2DArray'].forEach(function (pair) {
            var p = pair.split(':');
            add(p[0], p[1], 's', 1, 'uniform1i');
        });
        return table;
    }

    // what a uniform holds before anything is written to it
    function zeroOf(kind, count) {
        if (count === 1 && kind !== 'm') { return 0; }
        if (kind === 'i') { return new Int32Array(count); }
        if (kind === 'u') { return new Uint32Array(count); }
        return new Float32Array(count);
    }

    // The active uniforms of a linked program: {list, byName}. An array is listed
    // once, under its name without the [0] the driver adds.
    function readUniforms(gl, program, types) {
        var list = [], byName = dict();
        var n = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) || 0;
        for (var i = 0; i < n; i++) {
            var info = gl.getActiveUniform(program, i);
            if (!info) { continue; }
            var name = String(info.name).replace(/\[0\]$/, '');
            if (name in byName) { continue; }
            var t = types[info.type] || { name: 'unknown', kind: '', count: 0, call: '' };
            var sum = SM.suitState.parseSumName(name);
            var u = {
                name: name,
                type: t.name,
                kind: t.kind,
                count: t.count,
                call: t.call,
                size: info.size || 1,                   // more than 1 for an array
                loc: gl.getUniformLocation(program, name),
                zero: zeroOf(t.kind, t.count),
                // The settings the suit makes this one of, when the name is the tempo
                // or asks for a sum. null for any other name.
                parts: name === 'bpm' ? ['bpm'] : (sum ? sum.parts : null),
                held: false,        // those settings were all there at the last check
                blocked: false,     // declared with a type the suit would choke on
                fed: false,         // takes values from the state
                dirty: false        // the program holds something other than zero for it
            };
            list.push(u);
            byName[name] = u;
        }
        return { list: list, byName: byName };
    }

    // does this value have the shape the uniform takes?
    function fitsUniform(u, v) {
        if (u.count === 1 && u.kind !== 'm') { return typeof v === 'number'; }
        if (!isList(v) || v.length !== u.count) { return false; }
        for (var i = 0; i < v.length; i++) {
            if (typeof v[i] !== 'number') { return false; }
        }
        return true;
    }

    function isObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

    // The names of the suit sliders of a config entry that hold one number, on
    // either fin. Those are the ones the suit makes its sums of. An entry is read
    // the way SM.suitState reads it.
    function numberSliders(animation) {
        var out = dict();
        var list = animation && Array.isArray(animation.uniforms) ? animation.uniforms : [];
        list.forEach(function (u) {
            if (!isObject(u) || typeof u.name !== 'string' || !u.name) { return; }
            var split = u.perFin === true || (u.perFin === undefined && (isObject(u.left) || isObject(u.right)));
            (split ? [u.left, u.right] : [u]).forEach(function (cfg) {
                if (isObject(cfg) && (typeof cfg.value === 'number' || typeof cfg.value === 'boolean')) { out[u.name] = true; }
            });
        });
        return out;
    }

    // ---- the picture for a file that is missing

    // a soft grey checker, 32 pixel squares, as RGBA bytes
    function checkerBytes() {
        var data = new Uint8Array(STAND_IN * STAND_IN * 4), n = 0;
        for (var y = 0; y < STAND_IN; y++) {
            for (var x = 0; x < STAND_IN; x++) {
                var shade = (((x >> 5) + (y >> 5)) & 1) ? 108 : 88;
                data[n++] = shade;
                data[n++] = shade;
                data[n++] = shade + 6;
                data[n++] = 255;
            }
        }
        return data;
    }

    // The same checker on a canvas, with the name in small text: in the middle,
    // and again in two corners in case the shader only shows a part of the picture.
    // Gives null where there is no page to draw on.
    function standInCanvas(label) {
        var doc = root.document;
        if (!doc || typeof doc.createElement !== 'function') { return null; }
        try {
            var c = doc.createElement('canvas');
            c.width = STAND_IN;
            c.height = STAND_IN;
            var g = c.getContext('2d');
            if (!g) { return null; }
            for (var y = 0; y < STAND_IN; y += 32) {
                for (var x = 0; x < STAND_IN; x += 32) {
                    g.fillStyle = (((x + y) / 32) & 1) ? 'rgb(108, 108, 114)' : 'rgb(88, 88, 94)';
                    g.fillRect(x, y, 32, 32);
                }
            }
            var text = String(label);
            g.font = '13px sans-serif';
            g.textBaseline = 'middle';
            // a long name keeps its start and its end
            while (text.length > 8 && g.measureText(text).width > STAND_IN - 24) {
                var half = Math.floor((text.length - 4) / 2);
                text = text.slice(0, half) + '...' + text.slice(text.length - half);
            }
            var places = [[STAND_IN / 2, STAND_IN / 2, 'center'], [8, 14, 'left'], [STAND_IN - 8, STAND_IN - 14, 'right']];
            places.forEach(function (p) {
                var w = g.measureText(text).width + 12;
                var left = p[2] === 'center' ? p[0] - w / 2 : (p[2] === 'left' ? p[0] - 6 : p[0] - w + 6);
                g.fillStyle = 'rgba(20, 20, 24, 0.6)';
                g.fillRect(left, p[1] - 10, w, 20);
                g.fillStyle = 'rgb(236, 236, 242)';
                g.textAlign = p[2];
                g.fillText(text, p[0], p[1]);
            });
            return c;
        } catch (e) {
            return null;
        }
    }

    // An ImageBitmap drawn on a canvas of its own size. Gives null where there is
    // no page to draw on.
    function bitmapCanvas(bitmap, w, h) {
        var doc = root.document;
        if (!doc || typeof doc.createElement !== 'function') { return null; }
        try {
            var c = doc.createElement('canvas');
            c.width = w;
            c.height = h;
            var g = c.getContext('2d');
            if (!g) { return null; }
            g.drawImage(bitmap, 0, 0);
            return c;
        } catch (e) {
            return null;
        }
    }

    // ---- kinds of picture the loader can hand over

    function isVideo(el) {
        return !!el && typeof el.play === 'function' && 'videoWidth' in el;
    }

    function isBitmap(el) {
        return typeof root.ImageBitmap === 'function' && el instanceof root.ImageBitmap;
    }

    function pictureSize(el) {
        return {
            w: el.naturalWidth || el.videoWidth || el.width || 0,
            h: el.naturalHeight || el.videoHeight || el.height || 0
        };
    }

    // ---- the suit

    function create(canvas, options) {
        options = options || {};
        var gap = typeof options.gap === 'number' && isFinite(options.gap) && options.gap >= 0 ? Math.round(options.gap) : 48;
        canvas.width = FIN * 2 + gap;
        canvas.height = FIN;

        var gl = canvas.getContext('webgl2', {
            antialias: false,
            alpha: false,
            depth: false,
            stencil: false,
            preserveDrawingBuffer: !!options.preserveDrawingBuffer
        });
        if (!gl) { throw new Error(SM.t('suit.noWebgl')); }

        var state = options.state || SM.suitState.create({
            mirrorMode: options.mirrorMode,
            glideSeconds: options.glideSeconds
        });
        var emitter = new SM.Emitter();
        var types = typeTable(gl);

        var disposed = false;
        var lost = false;
        var maxUnits = 32, maxSize = 2048;

        // what lives on the graphics card. All of it is made again after a context loss.
        var disc = null, quad = null;       // {vao, buffer, count}
        var blit = null;                    // {program, flip}
        var zeroTexture = null;             // one clear pixel, for a picture that is still on its way
        var nothingTexture = null;          // the checker a sampler2D with no resource reads
        var soundTexture = null;
        var soundIsSilence = false;
        var targets = null;                 // {size, left: {pair: [{texture, fbo}, {texture, fbo}], cur}, right: {...}}

        // The program on screen: {source, fragment, program, size, usesEvents, lines,
        // list, byName, usesFeedback, fullQuad, fed, watch, errors, binds, numbers,
        // usesSound, needsNothing}. When a new source fails this one stays.
        var prog = null;
        // What each fin's own program would hold on the suit: name -> value.
        var shadow = { left: dict(), right: dict() };

        var sliders = dict();               // names of the suit sliders that hold one number
        var resources = [];                 // the resources of the animation on screen, in config order
        var assets = dict();                // "image:file:logo.png" -> the file behind one or more resources
        var videos = [];                    // the ones that are a video with its element there
        var spareUnit = FEEDBACK_UNIT + 1;  // first unit above the ones the suit uses
        var loader = null;
        var soundFn = null;
        var announced = false;

        var running = false, rafId = 0;
        var lastMs = null;                  // when the loop last drew
        var dueMs = null;                   // when the frame cap lets the next frame through
        var fpsCap = 0;
        var fps = 0, fpsFrom = null, fpsCount = 0, fpsReadings = [], lastDrawMs = null;
        var lastEvents = null;
        var pixel = new Uint8Array(4);
        var silence = new Float32Array(SOUND_WIDTH * 2);
        var soundCopy = new Float32Array(SOUND_WIDTH * 2);
        var complaints = dict();

        for (var s = SOUND_WIDTH; s < SOUND_WIDTH * 2; s++) { silence[s] = 0.5; }

        var suit = {
            state: state,
            canvas: canvas,
            missing: []
        };

        function complain(e) {
            var text = String(e && e.message ? e.message : e);
            if (!(text in complaints)) {
                complaints[text] = true;
                if (root.console && typeof root.console.error === 'function') { root.console.error('[suit]', e); }
            }
            emitter.emit('error', e);
        }

        // ---- textures

        // Every texture is made here, so every one is LINEAR, REPEAT and without
        // mipmaps, like on the suit. It is left bound on unit 0.
        function newTexture() {
            var texture = gl.createTexture();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
            return texture;
        }

        function restoreUnpack() {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);
        }

        // A picture the browser decoded, into a texture the way the suit loads one:
        // the bottom row of the file first (v = 1 is its top), colours and see
        // through parts as they are in the file, its real size. False when the
        // browser refuses the picture.
        function uploadPicture(texture, element) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            try {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, element);
                return true;
            } catch (e) {
                return false;
            } finally {
                restoreUnpack();
            }
        }

        // An ImageBitmap may hold its colours already multiplied by its alpha, and
        // browsers do not agree on whether the flip applies to one. Drawn on a canvas
        // first, it goes in the way every canvas does. One too large for a canvas
        // takes the other way in.
        function uploadBitmap(texture, bitmap, w, h) {
            var c = w * h <= CANVAS_AREA ? bitmapCanvas(bitmap, w, h) : null;
            if (!c) { return uploadTurned(texture, bitmap, w, h); }
            var done = uploadPicture(texture, c);
            c.width = 0;            // lets go of its pixels now
            c.height = 0;
            return done;
        }

        // Without a canvas: the bitmap goes in the way it comes, top row first, and
        // the graphics card turns it over, a copy between two framebuffers, byte for
        // byte. Its colours stay the way the bitmap holds them.
        function uploadTurned(texture, bitmap, w, h) {
            var plain = gl.createTexture(), from = gl.createFramebuffer(), to = gl.createFramebuffer();
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, plain);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
            gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
            try {
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
                gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plain, 0);
                gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
                gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
                gl.blitFramebuffer(0, 0, w, h, 0, h, w, 0, gl.COLOR_BUFFER_BIT, gl.NEAREST);
                return true;
            } catch (e) {
                return false;
            } finally {
                restoreUnpack();
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.deleteFramebuffer(from);
                gl.deleteFramebuffer(to);
                gl.deleteTexture(plain);
            }
        }

        function pixelTexture(r, g, b, a) {
            var texture = newTexture();
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
            return texture;
        }

        function standInTexture(label) {
            var texture = newTexture();
            var c = standInCanvas(label);
            if (!c || !uploadPicture(texture, c)) {
                gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, STAND_IN, STAND_IN, 0, gl.RGBA, gl.UNSIGNED_BYTE, checkerBytes());
            }
            return texture;
        }

        // ---- shaders and programs

        function compileShader(kind, source) {
            var shader = gl.createShader(kind);
            if (!shader) { return { shader: null, ok: false, log: '' }; }
            gl.shaderSource(shader, source);
            gl.compileShader(shader);
            return {
                shader: shader,
                ok: !!gl.getShaderParameter(shader, gl.COMPILE_STATUS),
                log: gl.getShaderInfoLog(shader) || ''
            };
        }

        // in_position sits at attribute 0 in every program, so one shape serves them all
        function linkProgram(vertex, fragment) {
            var program = gl.createProgram();
            if (!program) { return { program: null, ok: false, log: '' }; }
            gl.attachShader(program, vertex);
            gl.attachShader(program, fragment);
            gl.bindAttribLocation(program, 0, 'in_position');
            gl.linkProgram(program);
            return {
                program: program,
                ok: !!gl.getProgramParameter(program, gl.LINK_STATUS),
                log: gl.getProgramInfoLog(program) || ''
            };
        }

        // a compiled fragment shader with the engine's vertex stage for a picture of that size
        function linkFin(fragment, size) {
            var v = compileShader(gl.VERTEX_SHADER, vertexSource(size));
            if (!v.ok) {
                if (v.shader) { gl.deleteShader(v.shader); }
                return { ok: false, log: v.log };
            }
            var l = linkProgram(v.shader, fragment);
            gl.deleteShader(v.shader);          // the program keeps it for as long as it lives
            if (!l.ok) {
                if (l.program) { gl.deleteProgram(l.program); }
                return { ok: false, log: l.log };
            }
            return { ok: true, program: l.program };
        }

        function makeShape(points) {
            var buffer = gl.createBuffer(), vao = gl.createVertexArray();
            gl.bindVertexArray(vao);
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
            gl.enableVertexAttribArray(0);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.bindVertexArray(null);
            gl.bindBuffer(gl.ARRAY_BUFFER, null);
            return { vao: vao, buffer: buffer, count: points.length / 2 };
        }

        // Everything a fresh context needs before the first frame.
        function setup() {
            maxUnits = gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) || 32;
            maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;

            // the suit never blends, never tests depth and never cuts the picture
            gl.disable(gl.BLEND);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.STENCIL_TEST);
            gl.disable(gl.SCISSOR_TEST);
            gl.disable(gl.CULL_FACE);
            gl.disable(gl.DITHER);
            gl.colorMask(true, true, true, true);
            restoreUnpack();

            disc = makeShape(discVertices());
            quad = makeShape(quadVertices());

            var v = compileShader(gl.VERTEX_SHADER, BLIT_VERTEX);
            var f = compileShader(gl.FRAGMENT_SHADER, BLIT_FRAGMENT);
            var l = v.ok && f.ok ? linkProgram(v.shader, f.shader) : { ok: false, program: null, log: v.log + f.log };
            if (v.shader) { gl.deleteShader(v.shader); }
            if (f.shader) { gl.deleteShader(f.shader); }
            if (!l.ok) { throw new Error(SM.t('suit.noCopy', { log: l.log })); }
            blit = { program: l.program, flip: gl.getUniformLocation(l.program, 'uFlip') };
            gl.useProgram(blit.program);
            gl.uniform1i(gl.getUniformLocation(blit.program, 'uPicture'), 0);

            zeroTexture = pixelTexture(0, 0, 0, 0);
            nothingTexture = null;

            // the sound: 512 by 2, one channel, row 0 the spectrum, row 1 the waveform
            soundTexture = newTexture();
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R16F, SOUND_WIDTH, 2);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SOUND_WIDTH, 2, gl.RED, gl.FLOAT, silence);
            soundIsSilence = true;
        }

        // ---- the pictures drawn out of sight

        function makeTarget(size) {
            var texture = newTexture();
            gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size);
            var fbo = gl.createFramebuffer();
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            return { texture: texture, fbo: fbo };
        }

        function dropTargets() {
            if (!targets) { return; }
            [targets.left, targets.right].forEach(function (fin) {
                fin.pair.forEach(function (t) {
                    gl.deleteFramebuffer(t.fbo);
                    gl.deleteTexture(t.texture);
                });
            });
            targets = null;
        }

        // Two pictures per fin: the one being drawn and the one before it, which is
        // what prevFrame reads. New ones start clear, so prevFrame starts at zero.
        function buildTargets(size) {
            dropTargets();
            targets = {
                size: size,
                left: { pair: [makeTarget(size), makeTarget(size)], cur: 0 },
                right: { pair: [makeTarget(size), makeTarget(size)], cur: 0 }
            };
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }

        function clearFeedback() {
            if (lost || !targets) { return; }
            [targets.left, targets.right].forEach(function (fin) {
                fin.pair.forEach(function (t) {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
                    gl.clearColor(0, 0, 0, 0);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                });
            });
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }

        // the side of the picture as the graphics card can hold it
        function cardSize(size) {
            var n = typeof size === 'number' && isFinite(size) ? Math.trunc(size) : 1;
            return Math.max(1, Math.min(maxSize, n));
        }

        // ---- the program on screen

        function activeList() {
            if (!prog) { return []; }
            return prog.list.map(function (u) {
                return u.size > 1 ? { name: u.name, type: u.type, size: u.size } : { name: u.name, type: u.type };
            });
        }

        function dropProgram(p) {
            if (!p || lost) { return; }
            if (p.program) { gl.deleteProgram(p.program); }
            if (p.fragment) { gl.deleteShader(p.fragment); }
        }

        // Reads what the linked program uses. A new program starts with every
        // uniform at zero, so both fins forget what they had written.
        function readProgram(p) {
            var table = readUniforms(gl, p.program, types);
            p.list = table.list;
            p.byName = table.byName;
            var back = p.byName[FEEDBACK_NAME];
            // the engine asks whether the program has the name, whatever its type
            p.usesFeedback = back !== undefined;
            p.fullQuad = p.usesFeedback || p.usesEvents;
            p.fed = [];
            p.watch = [];
            p.errors = [];
            p.binds = [];
            p.numbers = [];
            p.usesSound = false;
            p.needsNothing = false;
            shadow.left = dict();
            shadow.right = dict();
        }

        // Is there a setting of that name that holds one number? A suit slider of the
        // config entry counts, and so does a value the page gave the state, on either
        // fin. Those are what the suit makes its sums of.
        function holdsNumber(name) {
            if (sliders[name]) { return true; }
            if (typeof state.getValue !== 'function') { return false; }
            return typeof state.getValue(name, 'left') === 'number' || typeof state.getValue(name, 'right') === 'number';
        }

        // Would the suit write this one by itself? It adds a sum up when every part
        // of the name is such a setting, and a song takes over bpm when there is a
        // bpm setting. "moonPhase" with no setting called moon is a name like any other.
        function partsHeld(u) {
            if (!u.parts) { return false; }
            for (var i = 0; i < u.parts.length; i++) {
                if (!holdsNumber(u.parts[i])) { return false; }
            }
            return true;
        }

        // Marks the uniforms the suit would choke on and lists the others. The engine
        // writes built-ins, sums, the song's tempo and texture units without a
        // safety net, so a type it can't write stops every frame, on both fins.
        function checkTypes() {
            var errors = [], fed = [], watch = [], pictures = dict();
            resources.forEach(function (r) {
                if (r.type === 'audio' || r.asset) { pictures[r.name] = true; }
            });
            pictures[FEEDBACK_NAME] = true;
            prog.list.forEach(function (u) {
                var want = null, key = null;
                u.held = partsHeld(u);
                if (hasOwn(BUILTINS, u.name)) {
                    want = BUILTINS[u.name].type;
                    key = 'builtin';
                } else if (u.held) {
                    want = 'float';
                    key = u.name === 'bpm' ? 'bpm' : 'sum';
                } else if (pictures[u.name] && (u.size > 1 || (u.kind !== 's' && (u.count !== 1 || u.kind === 'm')))) {
                    // the engine writes a unit number there: one whole number goes into
                    // any single number or sampler, never into a vector, a matrix or an array
                    want = 'sampler2D';
                    key = 'picture';
                }
                u.blocked = want !== null && (u.type !== want || u.size !== 1);
                if (u.blocked) {
                    var declared = u.type + (u.size > 1 ? '[' + u.size + ']' : '');
                    if (!prog.lines) { prog.lines = uniformLines(prog.source); }
                    errors.push({
                        line: prog.lines[u.name] || 0,
                        message: SM.t('suit.wrongType.' + key, { name: u.name, declared: declared, expected: want }),
                        code: 'wrongType',
                        uniform: u.name,
                        declared: declared,
                        expected: want
                    });
                }
                u.fed = !u.blocked && !!u.loc && u.size === 1 && (u.kind === 'f' || u.kind === 'i' || u.kind === 'u' || u.kind === 'm');
                if (u.fed) { fed.push(u); }
                // a name the suit may or may not write, with a type it could not write
                if (u.parts && !hasOwn(BUILTINS, u.name) && (u.type !== 'float' || u.size !== 1)) { watch.push(u); }
            });
            prog.errors = errors;
            prog.fed = fed;
            prog.watch = watch;
        }

        // The page can give the state a new setting at any time, and that can turn a
        // name into a sum. Only the few uniforms that would mind are looked at.
        function typesMoved() {
            for (var i = 0; i < prog.watch.length; i++) {
                if (partsHeld(prog.watch[i]) !== prog.watch[i].held) { return true; }
            }
            return false;
        }

        // points a sampler (every element of a sampler array) at a texture unit
        function point(u, unit) {
            if (u.size > 1) {
                gl.uniform1iv(u.loc, new Int32Array(u.size).fill(unit));
            } else {
                gl.uniform1i(u.loc, unit);
            }
        }

        // Tells every sampler of the program which texture unit to read. A sampler2D
        // with a resource gets that unit. prevFrame gets unit 15, after the
        // resources like on the suit, so it wins over a resource of the same name.
        // A sampler2D with nothing behind it reads unit 0, where a checker waits.
        // Any other kind of sampler can't be fed by the suit: each kind gets a unit
        // of its own with nothing on it, since two kinds on one unit is an error.
        function assignSamplers() {
            if (!prog || !prog.program || lost) { return; }
            gl.useProgram(prog.program);
            var taken = dict(), binds = [], odd = dict(), spare = spareUnit;
            prog.usesSound = false;
            prog.needsNothing = false;
            resources.forEach(function (r) {
                r.used = false;
                if (r.asset) { r.asset.used = false; }
            });
            resources.forEach(function (r) {
                var u = prog.byName[r.name];
                if (u === undefined || u.type !== 'sampler2D' || u.blocked || !u.loc || r.unit < 0 || taken[r.name]) { return; }
                if (r.name === FEEDBACK_NAME) { return; }
                point(u, r.unit);
                taken[r.name] = true;
                r.used = true;
                if (r.asset) { r.asset.used = true; }
                binds.push(r);
                if (r.type === 'audio') { prog.usesSound = true; }
            });
            prog.list.forEach(function (u) {
                if (u.kind !== 's' || !u.loc || taken[u.name]) { return; }
                if (u.type === 'sampler2D') {
                    if (u.name === FEEDBACK_NAME && !u.blocked) {
                        point(u, FEEDBACK_UNIT);
                    } else {
                        point(u, 0);
                        prog.needsNothing = true;
                    }
                    return;
                }
                if (odd[u.type] === undefined) {
                    odd[u.type] = spare < maxUnits ? spare : maxUnits - 1;
                    spare += 1;
                }
                point(u, odd[u.type]);
            });
            prog.binds = binds;

            // A picture name on a plain number: the engine writes the unit number
            // there on every frame, after the settings. prevFrame gets 15 that way.
            var numbers = [];
            function number(u, unit) {
                if (u !== undefined && u.fed && u.count === 1 && u.kind !== 'm') { numbers.push({ uniform: u, unit: unit }); }
            }
            resources.forEach(function (r) {
                var there = r.type === 'audio' || (r.asset && r.asset.state !== 'missing');
                if (there && r.unit >= 0) { number(prog.byName[r.name], r.unit); }
            });
            number(prog.byName[FEEDBACK_NAME], FEEDBACK_UNIT);
            prog.numbers = numbers;
        }

        function refresh() {
            if (!prog || !prog.program) { return; }
            checkTypes();
            assignSamplers();
        }

        // a new vertex stage for a new picture size, the fragment shader stays
        function relink(size) {
            var l = linkFin(prog.fragment, size);
            prog.size = size;               // right or wrong, it is not tried again on every frame
            if (!l.ok) {
                complain(new Error(SM.t('suit.noLink', { size: size, log: l.log })));
                return;
            }
            gl.deleteProgram(prog.program);
            prog.program = l.program;
            readProgram(prog);
            refresh();
        }

        // the picture size the state asks for: buffers and vertex stage follow it
        function fitSize(size) {
            size = cardSize(size);
            if (!targets || targets.size !== size) { buildTargets(size); }
            if (prog && prog.program && prog.size !== size) { relink(size); }
        }

        // the size the state will draw at once it has this animation
        function sizeFor(animation) {
            var scale = animation ? animation.renderScale : undefined;
            if (!(typeof scale === 'number' && isFinite(scale) && scale > 0)) {
                scale = typeof state.renderScale === 'function' ? state.renderScale() : 1;
            }
            return cardSize(SM.suitState.renderSize(scale));
        }

        // Compiles a text without showing it. While the picture is lost nobody can
        // tell, and setProgram says that.
        function check(source) {
            if (disposed || lost || gl.isContextLost()) { return { ok: true, errors: [] }; }
            var c = compileShader(gl.FRAGMENT_SHADER, String(source));
            if (c.shader) { gl.deleteShader(c.shader); }
            if (c.ok) { return { ok: true, errors: [] }; }
            var errors = parseLog(c.log);
            return { ok: false, errors: errors.length ? errors : [{ line: 0, message: SM.t('suit.noReason') }] };
        }

        function setProgram(o) {
            o = o || {};
            var source = typeof o.source === 'string' ? o.source : String(o.source === undefined || o.source === null ? '' : o.source);
            var animation = o.animation || null;
            if (disposed) { return { ok: false, errors: [], active: [] }; }
            if (lost || gl.isContextLost()) {
                return { ok: false, errors: [{ line: 0, message: SM.t('suit.lost'), code: 'lost' }], active: activeList() };
            }

            // the same text as the one on screen needs no compiling
            if (!(prog && prog.program && prog.source === source)) {
                var c = compileShader(gl.FRAGMENT_SHADER, source);
                var l = c.ok ? linkFin(c.shader, sizeFor(animation)) : { ok: false, log: c.log };
                var errors = null;
                if (!l.ok) {
                    errors = parseLog(l.log);
                    if (!errors.length) { errors = [{ line: 0, message: SM.t(gl.isContextLost() ? 'suit.lost' : 'suit.noReason') }]; }
                } else if (gl.getProgramParameter(l.program, gl.ACTIVE_UNIFORM_BLOCKS)) {
                    // Nothing on the suit fills a uniform block, so what it reads there is
                    // not defined. A browser does not draw such a program at all.
                    gl.deleteProgram(l.program);
                    var opened = blockLines(source);
                    errors = (opened.length ? opened : [0]).map(function (line) {
                        return { line: line, message: SM.t('suit.noBlock'), code: 'uniformBlock' };
                    });
                }
                if (errors) {
                    if (c.shader) { gl.deleteShader(c.shader); }
                    // like on the suit, the program that worked stays on screen
                    return { ok: false, errors: errors, active: activeList() };
                }
                dropProgram(prog);
                prog = {
                    source: source,
                    fragment: c.shader,
                    program: l.program,
                    size: sizeFor(animation),
                    usesEvents: source.indexOf(EVENTS_MARK) >= 0,
                    lines: null         // where each uniform is declared, worked out when an error needs it
                };
                readProgram(prog);
            } else if (!o.keep) {
                // a fresh start on the suit is a fresh program, with nothing written to it yet
                shadow.left = dict();
                shadow.right = dict();
            }

            var active = activeList();
            var link = {
                animation: animation,
                active: { left: active, right: active.slice() },
                usesEvents: prog.usesEvents
            };
            if (o.keep) {
                state.relink(link);
            } else {
                state.load(link);
                clearFeedback();            // a fresh start has no last picture
                lastEvents = null;
            }
            // the state has the settings of this animation now, and the type check asks it
            sliders = numberSliders(animation);
            setResources(animation);        // ends with the type check and the samplers
            if (typeof state.renderSize === 'function') { fitSize(state.renderSize()); }
            return { ok: true, errors: prog.errors.slice(), active: active };
        }

        // ---- resources: the textures a config entry names

        function announce() {
            if (announced) { return; }
            announced = true;
            Promise.resolve().then(function () {
                announced = false;
                if (!disposed) { emitter.emit('resources', { missing: suit.missing.slice() }); }
            });
        }

        function dropAsset(asset) {
            if (asset.texture && !lost) { gl.deleteTexture(asset.texture); }
            asset.texture = null;
            if (asset.video && asset.element) {
                try { asset.element.pause(); } catch (e) { /* not worth a word */ }
            }
        }

        // Makes the texture of a file that arrived, or of its stand-in.
        function fillAsset(asset) {
            if (asset.texture) { gl.deleteTexture(asset.texture); }
            asset.texture = null;
            asset.video = false;
            asset.seen = -1;
            if (asset.state === 'ready') {
                var el = asset.element;
                if (isVideo(el)) {
                    // one silent element that loops, for both fins. Its frames come in while drawing.
                    asset.video = true;
                    try {
                        el.muted = true;
                        el.loop = true;
                        el.playsInline = true;
                    } catch (e) { /* a strange element, it plays as it is */ }
                    asset.texture = pixelTexture(0, 0, 0, 0);
                } else {
                    var size = pictureSize(el);
                    var fits = size.w > 0 && size.h > 0 && size.w <= maxSize && size.h <= maxSize;
                    var texture = fits ? newTexture() : null;
                    if (fits && (isBitmap(el) ? uploadBitmap(texture, el, size.w, size.h) : uploadPicture(texture, el))) {
                        asset.texture = texture;
                    } else {
                        if (texture) { gl.deleteTexture(texture); }
                        refuse(asset);
                    }
                }
            }
            if (asset.state === 'missing') { asset.texture = standInTexture(asset.label); }
        }

        // A picture the graphics card can't take (too big, or the browser will not
        // hand its pixels over) is as good as missing. It is not tried again as
        // long as the loader gives this very one.
        function refuse(asset) {
            asset.refused = asset.element;
            asset.element = null;
            asset.state = 'missing';
            asset.video = false;
        }

        // what the loader gave for a file: a picture, or nothing
        function settle(asset, el) {
            var usable = !!el && (isVideo(el) || (pictureSize(el).w > 0 && pictureSize(el).h > 0));
            if (usable && asset.state === 'ready' && asset.element === el) { return; }      // the picture it already has
            // still not there, or still the one that was refused
            if (asset.state === 'missing' && (asset.texture || lost) && (!usable || asset.refused === el)) { return; }
            if (asset.video && asset.element && asset.element !== el) {
                try { asset.element.pause(); } catch (e) { /* not worth a word */ }
            }
            asset.refused = null;
            asset.element = usable ? el : null;
            asset.state = usable ? 'ready' : 'missing';
            if (!lost) { fillAsset(asset); }
        }

        function request(asset, res) {
            var ticket = ++asset.ticket;
            if (!res.file || !loader) {
                settle(asset, null);
                return;
            }
            var promise;
            try {
                promise = Promise.resolve(loader({ name: res.name, type: res.type, file: res.file }));
            } catch (e) {
                promise = Promise.resolve(null);
            }
            promise.then(function (el) { return el; }, function () { return null; }).then(function (el) {
                // an answer that comes after the animation moved on is dropped
                if (disposed || assets[asset.key] !== asset || asset.ticket !== ticket) { return; }
                settle(asset, el);
                layout();
                announce();
            });
        }

        // Gives every resource its texture unit: from 2 on in the order of the config
        // entry, like the engine. A file that is missing takes no unit there, so the
        // ones after it sit where they sit on the suit. Its stand-in goes above the
        // units the suit uses. Unit 15 is not left out: on the suit a fourteenth
        // resource shares it with prevFrame, and there prevFrame wins.
        function layout() {
            var next = FIRST_UNIT, late = [], names = [];
            function take() {
                if (next >= maxUnits) { return -1; }
                next += 1;
                return next - 1;
            }
            resources.forEach(function (r) {
                r.unit = -1;
                if (r.type === 'audio') {
                    r.unit = take();
                } else if (r.asset) {
                    if (r.asset.state === 'missing') {
                        late.push(r);
                        names.push(r.name);
                    } else {
                        r.unit = take();
                    }
                }
            });
            var spare = Math.max(next, FEEDBACK_UNIT + 1);
            late.forEach(function (r) {
                r.unit = spare < maxUnits ? spare : -1;
                spare += 1;
            });
            spareUnit = spare;
            if (names.join('\n') !== suit.missing.join('\n')) { suit.missing = names; }
            videos = [];
            Object.keys(assets).forEach(function (key) {
                var asset = assets[key];
                asset.used = false;
                if (asset.video && asset.state === 'ready' && asset.element && asset.texture) { videos.push(asset); }
            });
            refresh();          // also marks the files the shader reads
        }

        function requestAll() {
            var asked = dict();
            resources.forEach(function (r) {
                if (r.asset && !asked[r.asset.key]) {
                    asked[r.asset.key] = true;
                    request(r.asset, r);
                }
            });
        }

        function setResources(animation) {
            var list = animation && Array.isArray(animation.resources) ? animation.resources : [];
            var next = [], kept = dict(), names = dict();
            list.forEach(function (res) {
                if (!res || typeof res.name !== 'string' || !res.name || names[res.name]) { return; }
                names[res.name] = true;
                var r = { name: res.name, type: res.type, file: res.file, asset: null, unit: -1, used: false };
                if (res.type === 'image' || res.type === 'video') {
                    var file = typeof res.file === 'string' ? res.file : '';
                    // a resource without a file has a stand-in of its own
                    var key = res.type + ':' + (file ? 'file:' + file : 'name:' + res.name);
                    if (!assets[key]) {
                        assets[key] = {
                            key: key, type: res.type, file: file, label: file || res.name,
                            state: 'loading', element: null, refused: null, texture: null, video: false, used: false,
                            ticket: 0, seen: -1
                        };
                    }
                    kept[key] = true;
                    r.file = file || undefined;
                    r.asset = assets[key];
                }
                // any other type is one the engine does not know: it takes no unit
                next.push(r);
            });
            Object.keys(assets).forEach(function (key) {
                if (!kept[key]) {
                    dropAsset(assets[key]);
                    delete assets[key];
                }
            });
            resources = next;
            // asked for again on every call, so a file that changed under the same name is picked up
            requestAll();
            layout();
            announce();
        }

        function textureOf(r) {
            if (r.type === 'audio') { return soundTexture; }
            return (r.asset && r.asset.texture) || zeroTexture;
        }

        // Videos play while the clock runs, at the speed of the clock. A new frame
        // goes in once per drawn frame, only for a video the shader reads.
        function syncVideos() {
            var speed = state.clock.speed;
            var play = running && !state.clock.paused && speed > 0;
            var rate = Math.min(4, Math.max(0.25, speed));      // browsers refuse rates far from 1
            var list = videos, refused = false;
            for (var i = 0; i < list.length; i++) {
                var asset = list[i], v = asset.element;
                try {
                    if (play && v.playbackRate !== rate) { v.playbackRate = rate; }
                    if (play && v.paused) {
                        var p = v.play();
                        if (p && typeof p.catch === 'function') { p.catch(function () { /* stays on the frame it has */ }); }
                    } else if (!play && !v.paused) {
                        v.pause();
                    }
                } catch (e) { /* a video that will not play shows the frame it has */ }
                if (!asset.used || !(v.readyState >= 2) || !(v.videoWidth > 0) || !(v.videoHeight > 0)) { continue; }
                if (asset.seen === v.currentTime) { continue; }
                if (v.videoWidth <= maxSize && v.videoHeight <= maxSize && uploadPicture(asset.texture, v)) {
                    asset.seen = v.currentTime;
                } else {
                    // too big, or the browser will not hand over its frames: the stand-in from now on
                    try { v.pause(); } catch (e2) { /* not worth a word */ }
                    refuse(asset);
                    fillAsset(asset);
                    refused = true;
                }
            }
            if (refused) {
                layout();
                announce();
            }
        }

        function holdVideos() {
            Object.keys(assets).forEach(function (key) {
                var asset = assets[key];
                if (asset.video && asset.element) {
                    try { asset.element.pause(); } catch (e) { /* not worth a word */ }
                }
            });
        }

        // The sound of this frame: 512 spectrum values then 512 waveform values.
        // Nothing from the page means silence, which is a flat spectrum and a
        // waveform resting at 0.5.
        function uploadSound(data) {
            var rows = null;
            if (data && typeof data.length === 'number' && data.length >= SOUND_WIDTH * 2) {
                if (data instanceof Float32Array && data.length === SOUND_WIDTH * 2) {
                    rows = data;
                } else {
                    for (var i = 0; i < SOUND_WIDTH * 2; i++) { soundCopy[i] = +data[i]; }
                    rows = soundCopy;
                }
            }
            if (rows === null) {
                if (soundIsSilence) { return; }
                rows = silence;
            }
            soundIsSilence = rows === silence;
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, soundTexture);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, SOUND_WIDTH, 2, gl.RED, gl.FLOAT, rows);
        }

        // ---- one frame

        // Writes what one fin gets into the program. On the suit each fin has a
        // program of its own that keeps what was last written to it. Here both share
        // one, so each fin's table is written in full before that fin is drawn.
        function feed(side, fin) {
            var own = shadow[side], names, i, u, v;
            names = Object.keys(fin.builtins);
            for (i = 0; i < names.length; i++) {
                u = prog.byName[names[i]];
                if (u !== undefined && u.fed && fitsUniform(u, fin.builtins[names[i]])) { own[u.name] = fin.builtins[names[i]]; }
            }
            // the settings go in after the built-ins, like on the suit
            names = Object.keys(fin.values);
            for (i = 0; i < names.length; i++) {
                u = prog.byName[names[i]];
                // a value whose shape does not fit is skipped without a word, the engine only logs it
                if (u !== undefined && u.fed && fitsUniform(u, fin.values[names[i]])) { own[u.name] = fin.values[names[i]]; }
            }
            // and last the unit numbers of pictures whose name sits on a plain number
            for (i = 0; i < prog.numbers.length; i++) { own[prog.numbers[i].uniform.name] = prog.numbers[i].unit; }
            for (i = 0; i < prog.fed.length; i++) {
                u = prog.fed[i];
                v = own[u.name];
                if (v === undefined) {
                    if (!u.dirty) { continue; }
                    v = u.zero;             // this fin never wrote it, the other one did
                    u.dirty = false;
                } else {
                    u.dirty = true;
                }
                if (u.kind === 'm') {
                    gl[u.call](u.loc, false, v);
                } else {
                    gl[u.call](u.loc, v);
                }
            }
        }

        // Runs the shader for one fin into a picture out of sight and gives back the
        // texture that holds it.
        function drawFin(side, fin, again) {
            var t = targets[side];
            // a new frame draws into the other picture. The same frame again draws over itself.
            if (!again) { t.cur = 1 - t.cur; }
            var into = t.pair[t.cur], before = t.pair[1 - t.cur];

            gl.bindFramebuffer(gl.FRAMEBUFFER, into.fbo);
            gl.viewport(0, 0, targets.size, targets.size);
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);

            gl.useProgram(prog.program);
            feed(side, fin);

            // Unit 0 held the picture that was last copied to the canvas, which can be
            // the one being drawn now. A texture can't be read while it is drawn into.
            gl.activeTexture(gl.TEXTURE0);
            if (prog.needsNothing) {
                if (!nothingTexture) { nothingTexture = standInTexture(SM.t('suit.noPicture')); }
                gl.bindTexture(gl.TEXTURE_2D, nothingTexture);
            } else {
                gl.bindTexture(gl.TEXTURE_2D, zeroTexture);
            }
            for (var i = 0; i < prog.binds.length; i++) {
                gl.activeTexture(gl.TEXTURE0 + prog.binds[i].unit);
                gl.bindTexture(gl.TEXTURE_2D, textureOf(prog.binds[i]));
            }
            // after the resources, like on the suit, so the last picture wins unit 15
            if (prog.usesFeedback) {
                gl.activeTexture(gl.TEXTURE0 + FEEDBACK_UNIT);
                gl.bindTexture(gl.TEXTURE_2D, before.texture);
            }

            var shape = prog.fullQuad ? quad : disc;
            gl.bindVertexArray(shape.vao);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, shape.count);
            return into.texture;
        }

        // copies a finished picture to its place on the canvas
        function show(texture, x, flip) {
            gl.viewport(x, 0, FIN, FIN);
            gl.bindTexture(gl.TEXTURE_2D, texture);
            gl.uniform1f(blit.flip, flip ? 1 : 0);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, quad.count);
        }

        function countFps(nowMs) {
            if (lastDrawMs !== null && nowMs - lastDrawMs > 1000) {
                // the loop stood still for a while: start counting again
                fpsFrom = null;
                fpsReadings = [];
                fps = 0;
            }
            lastDrawMs = nowMs;
            if (fpsFrom === null) {
                fpsFrom = nowMs;
                fpsCount = 0;
                return;
            }
            fpsCount += 1;
            var span = nowMs - fpsFrom;
            if (span >= FPS_WINDOW) {
                fpsReadings.push(fpsCount * 1000 / span);
                if (fpsReadings.length > FPS_READINGS) { fpsReadings.shift(); }
                var sum = 0;
                for (var i = 0; i < fpsReadings.length; i++) { sum += fpsReadings[i]; }
                fps = Math.round(sum / fpsReadings.length * 10) / 10;
                fpsFrom = nowMs;
                fpsCount = 0;
            }
        }

        // One frame, in the order the engine keeps: the clock, the inputs, every
        // picture out of sight, then the canvas once, then the event pixel.
        function drawFrame(nowMs, step) {
            if (disposed || lost || gl.isContextLost()) { return false; }
            if (step > 0) { state.clock.tick(step); }

            // the page's sound callback also keeps its music clock going, so it runs before the state
            var sound = null;
            if (soundFn) {
                try { sound = soundFn(state.clock.elapsed()); } catch (e) { complain(e); }
            }

            var f = state.frame();
            var mirror = f.mirror || { on: false, flip: false, reason: 'empty' };
            var again = !!f.redraw;
            fitSize(f.size);
            syncVideos();

            var rightPicture = null, leftPicture = null, drawn = 0;
            if (prog && prog.program) {
                if (prog.watch.length && typesMoved()) { checkTypes(); }
                if (prog.usesSound) { uploadSound(sound); }
                if (f.fins.right.draw) {
                    rightPicture = drawFin('right', f.fins.right, again);
                    drawn += 1;
                }
                if (mirror.on) {
                    leftPicture = rightPicture;         // one picture for both fins
                } else if (f.fins.left.draw) {
                    leftPicture = drawFin('left', f.fins.left, again);
                    drawn += 1;
                }
            }

            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            if (leftPicture || rightPicture) {
                gl.useProgram(blit.program);
                gl.bindVertexArray(quad.vao);
                gl.activeTexture(gl.TEXTURE0);
                if (leftPicture) { show(leftPicture, 0, mirror.on && !!mirror.flip); }
                if (rightPicture) { show(rightPicture, FIN + gap, false); }
            }

            // The engine reads the pixel every other frame, only at render scale 1.
            // Between two readings the last one stands.
            var eventsRead = false;
            var watching = !!(prog && prog.usesEvents && rightPicture) &&
                (typeof state.renderScale === 'function' ? state.renderScale() === 1 : targets.size === FIN);
            if (!watching) {
                lastEvents = null;
            } else if (f.readEvents) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, targets.right.pair[targets.right.cur].fbo);
                gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                lastEvents = { glitch: pixel[0] / 255, host: pixel[1] / 255, event: Math.round(pixel[2] / 255 * 3) };
                eventsRead = true;
            }

            countFps(nowMs);
            var time = f.fins.right.draw ? f.fins.right.builtins.iTime : 0;
            if (typeof time !== 'number') { time = state.inspect().time; }      // a suit slider named iTime took its place
            emitter.emit('frame', {
                fps: fps,
                mirror: mirror,
                events: lastEvents ? { glitch: lastEvents.glitch, host: lastEvents.host, event: lastEvents.event } : null,
                time: time,
                // extras
                size: targets ? targets.size : 0,
                drawn: drawn,
                redraw: again,
                eventsRead: eventsRead
            });
            return true;
        }

        // ---- the loop

        function now() {
            return root.performance && typeof root.performance.now === 'function' ? root.performance.now() : Date.now();
        }

        function loop(t) {
            if (!running) { return; }
            rafId = root.requestAnimationFrame(loop);
            if (typeof t !== 'number') { t = now(); }
            if (fpsCap > 0) {
                // Frames are let through on a steady beat. One that comes a little early
                // still counts, or a 60 Hz screen capped at 60 would drop every other one.
                var every = 1000 / fpsCap;
                if (dueMs === null) { dueMs = t; }
                if (t < dueMs - Math.min(4, every / 4)) { return; }
                dueMs += every;
                if (dueMs <= t) { dueMs = t + every; }
            }
            var step = lastMs === null ? 0 : Math.min(MAX_STEP, Math.max(0, (t - lastMs) / 1000));
            lastMs = t;
            try {
                drawFrame(t, step);
            } catch (e) {
                complain(e);
            }
        }

        function start() {
            if (disposed || running) { return; }
            running = true;
            lastMs = null;
            dueMs = null;
            rafId = root.requestAnimationFrame(loop);
        }

        function stop() {
            if (!running) { return; }
            running = false;
            root.cancelAnimationFrame(rafId);
            holdVideos();
        }

        // draws now, at the time the clock shows. The clock is not moved.
        function drawOnce() {
            try {
                return drawFrame(now(), 0);
            } catch (e) {
                complain(e);
                return false;
            }
        }

        function setFpsCap(n) {
            fpsCap = typeof n === 'number' && isFinite(n) && n > 0 ? n : 0;
            dueMs = null;
        }

        // ---- context loss

        function forget() {
            disc = null;
            quad = null;
            blit = null;
            zeroTexture = null;
            nothingTexture = null;
            soundTexture = null;
            targets = null;
            if (prog) {
                prog.program = null;
                prog.fragment = null;
            }
            Object.keys(assets).forEach(function (key) { assets[key].texture = null; });
        }

        function onLost(event) {
            if (event && typeof event.preventDefault === 'function') { event.preventDefault(); }    // or it never comes back
            if (disposed || lost) { return; }
            lost = true;
            forget();
            emitter.emit('lost');
        }

        // makes everything again: shapes, programs, buffers, textures, the shader that was on screen
        function rebuild() {
            setup();
            var size = typeof state.renderSize === 'function' ? cardSize(state.renderSize()) : FIN;
            buildTargets(size);
            if (prog) {
                var c = compileShader(gl.FRAGMENT_SHADER, prog.source);
                var l = c.ok ? linkFin(c.shader, size) : { ok: false, log: c.log };
                if (l.ok) {
                    prog.fragment = c.shader;
                    prog.program = l.program;
                    prog.size = size;
                    readProgram(prog);
                } else {
                    if (c.shader) { gl.deleteShader(c.shader); }
                    prog = null;
                }
            }
            Object.keys(assets).forEach(function (key) {
                if (assets[key].state !== 'loading') { fillAsset(assets[key]); }
            });
            layout();
        }

        function onRestored() {
            if (disposed || !lost) { return; }
            lost = false;
            try {
                rebuild();
            } catch (e) {
                complain(e);
            }
            lastMs = null;
            emitter.emit('restored');
        }

        // ---- the rest of the API

        function setResourceLoader(fn) {
            loader = typeof fn === 'function' ? fn : null;
            if (disposed) { return; }
            requestAll();
            layout();
            announce();
        }

        function finRect(fin) {
            return { x: fin === 'right' ? FIN + gap : 0, y: 0, w: FIN, h: FIN };
        }

        function inspect() {
            return {
                size: targets ? targets.size : 0,
                running: running,
                lost: lost,
                fpsCap: fpsCap,
                fps: fps,
                program: !!(prog && prog.program),
                fullQuad: !!(prog && prog.fullQuad),
                feedback: !!(prog && prog.usesFeedback),
                events: !!(prog && prog.usesEvents),
                sound: !!(prog && prog.usesSound),
                soundFormat: 'R16F',
                resources: resources.map(function (r) {
                    return {
                        name: r.name, type: r.type, file: r.file, unit: r.unit, used: r.used,
                        state: r.type === 'audio' ? 'ready' : (r.asset ? r.asset.state : 'unknown'),
                        // the file came, but the graphics card or the browser would not take it
                        refused: !!(r.asset && r.asset.state === 'missing' && r.asset.refused)
                    };
                }),
                active: activeList(),
                errors: prog ? prog.errors.slice() : []
            };
        }

        function dispose() {
            if (disposed) { return; }
            stop();
            holdVideos();
            disposed = true;
            canvas.removeEventListener('webglcontextlost', onLost, false);
            canvas.removeEventListener('webglcontextrestored', onRestored, false);
            if (!lost && !gl.isContextLost()) {
                dropTargets();
                dropProgram(prog);
                Object.keys(assets).forEach(function (key) {
                    if (assets[key].texture) { gl.deleteTexture(assets[key].texture); }
                });
                [zeroTexture, nothingTexture, soundTexture].forEach(function (t) {
                    if (t) { gl.deleteTexture(t); }
                });
                [disc, quad].forEach(function (shape) {
                    if (shape) {
                        gl.deleteVertexArray(shape.vao);
                        gl.deleteBuffer(shape.buffer);
                    }
                });
                if (blit) { gl.deleteProgram(blit.program); }
            }
            forget();
            prog = null;
            resources = [];
            assets = dict();
            videos = [];
            suit.missing = [];
        }

        canvas.addEventListener('webglcontextlost', onLost, false);
        canvas.addEventListener('webglcontextrestored', onRestored, false);

        if (gl.isContextLost()) {
            lost = true;                    // it starts once the context is back
        } else {
            setup();
            buildTargets(cardSize(typeof state.renderSize === 'function' ? state.renderSize() : FIN));
        }

        suit.setProgram = setProgram;
        suit.check = check;
        suit.setResourceLoader = setResourceLoader;
        suit.setAudio = function (fn) { soundFn = typeof fn === 'function' ? fn : null; };
        suit.start = start;
        suit.stop = stop;
        suit.drawOnce = drawOnce;
        suit.setFpsCap = setFpsCap;
        suit.resetFeedback = clearFeedback;
        suit.on = function (name, fn) { return emitter.on(name, fn); };
        suit.finRect = finRect;
        suit.dispose = dispose;
        // extras
        suit.inspect = inspect;
        return suit;
    }

    SM.suit = {
        create: create,
        // extras
        parseLog: parseLog,
        uniformLines: uniformLines,
        discVertices: discVertices,
        quadVertices: quadVertices,
        vertexSource: vertexSource,
        blitSources: { vertex: BLIT_VERTEX, fragment: BLIT_FRAGMENT }
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.suit; }
})(typeof window !== 'undefined' ? window : globalThis);
