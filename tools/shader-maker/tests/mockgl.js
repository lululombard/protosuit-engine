// A strict pretend WebGL2 context for Node. It draws nothing. It keeps the
// state a real context keeps and writes down every rule that is broken, so a
// test can run the suit for some frames and then ask "any mistake?".
// Shaders are checked and linked for real with glslangValidator, which also
// says which uniforms are active.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const C = {
    NO_ERROR: 0, NONE: 0,
    INVALID_ENUM: 0x0500, INVALID_VALUE: 0x0501, INVALID_OPERATION: 0x0502, INVALID_FRAMEBUFFER_OPERATION: 0x0506,
    CONTEXT_LOST_WEBGL: 0x9242,
    TRIANGLES: 0x0004, TRIANGLE_STRIP: 0x0005, TRIANGLE_FAN: 0x0006,
    COLOR_BUFFER_BIT: 0x4000,
    BLEND: 0x0BE2, DEPTH_TEST: 0x0B71, STENCIL_TEST: 0x0B90, SCISSOR_TEST: 0x0C11, CULL_FACE: 0x0B44, DITHER: 0x0BD0,
    UNSIGNED_BYTE: 0x1401, INT: 0x1404, UNSIGNED_INT: 0x1405, FLOAT: 0x1406, HALF_FLOAT: 0x140B,
    RED: 0x1903, RGBA: 0x1908, RGBA8: 0x8058, R16F: 0x822D, R32F: 0x822E,
    TEXTURE_2D: 0x0DE1, TEXTURE_3D: 0x806F, TEXTURE_CUBE_MAP: 0x8513, TEXTURE_2D_ARRAY: 0x8C1A,
    TEXTURE0: 0x84C0,
    TEXTURE_MAG_FILTER: 0x2800, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    NEAREST: 0x2600, LINEAR: 0x2601, NEAREST_MIPMAP_LINEAR: 0x2702, LINEAR_MIPMAP_LINEAR: 0x2703,
    REPEAT: 0x2901, CLAMP_TO_EDGE: 0x812F,
    FRAMEBUFFER: 0x8D40, READ_FRAMEBUFFER: 0x8CA8, DRAW_FRAMEBUFFER: 0x8CA9,
    COLOR_ATTACHMENT0: 0x8CE0, FRAMEBUFFER_COMPLETE: 0x8CD5, FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8CD6,
    FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT: 0x8CD7,
    FRAGMENT_SHADER: 0x8B30, VERTEX_SHADER: 0x8B31, COMPILE_STATUS: 0x8B81, LINK_STATUS: 0x8B82, ACTIVE_UNIFORMS: 0x8B86, ACTIVE_UNIFORM_BLOCKS: 0x8A36,
    ARRAY_BUFFER: 0x8892, STATIC_DRAW: 0x88E4,
    UNPACK_ALIGNMENT: 0x0CF5, UNPACK_FLIP_Y_WEBGL: 0x9240, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243, BROWSER_DEFAULT_WEBGL: 0x9244,
    MAX_TEXTURE_SIZE: 0x0D33, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 0x8B4D,
    FLOAT_VEC2: 0x8B50, FLOAT_VEC3: 0x8B51, FLOAT_VEC4: 0x8B52,
    INT_VEC2: 0x8B53, INT_VEC3: 0x8B54, INT_VEC4: 0x8B55,
    BOOL: 0x8B56, BOOL_VEC2: 0x8B57, BOOL_VEC3: 0x8B58, BOOL_VEC4: 0x8B59,
    FLOAT_MAT2: 0x8B5A, FLOAT_MAT3: 0x8B5B, FLOAT_MAT4: 0x8B5C,
    FLOAT_MAT2x3: 0x8B65, FLOAT_MAT2x4: 0x8B66, FLOAT_MAT3x2: 0x8B67, FLOAT_MAT3x4: 0x8B68,
    FLOAT_MAT4x2: 0x8B69, FLOAT_MAT4x3: 0x8B6A,
    UNSIGNED_INT_VEC2: 0x8DC6, UNSIGNED_INT_VEC3: 0x8DC7, UNSIGNED_INT_VEC4: 0x8DC8,
    SAMPLER_2D: 0x8B5E, SAMPLER_3D: 0x8B5F, SAMPLER_CUBE: 0x8B60, SAMPLER_2D_SHADOW: 0x8B62,
    SAMPLER_2D_ARRAY: 0x8DC1, SAMPLER_2D_ARRAY_SHADOW: 0x8DC4, SAMPLER_CUBE_SHADOW: 0x8DC5,
    INT_SAMPLER_2D: 0x8DCA, INT_SAMPLER_3D: 0x8DCB, INT_SAMPLER_CUBE: 0x8DCC, INT_SAMPLER_2D_ARRAY: 0x8DCF,
    UNSIGNED_INT_SAMPLER_2D: 0x8DD2, UNSIGNED_INT_SAMPLER_3D: 0x8DD3, UNSIGNED_INT_SAMPLER_CUBE: 0x8DD4,
    UNSIGNED_INT_SAMPLER_2D_ARRAY: 0x8DD7
};

// what each uniform type takes: the calls that may write it, how many numbers one element holds
const UNIFORM_RULES = {};
function rule(type, calls, count, sampler) { UNIFORM_RULES[C[type]] = { type: type, calls: calls, count: count, sampler: sampler || null }; }
rule('FLOAT', ['uniform1f', 'uniform1fv'], 1);
rule('FLOAT_VEC2', ['uniform2f', 'uniform2fv'], 2);
rule('FLOAT_VEC3', ['uniform3f', 'uniform3fv'], 3);
rule('FLOAT_VEC4', ['uniform4f', 'uniform4fv'], 4);
rule('INT', ['uniform1i', 'uniform1iv'], 1);
rule('INT_VEC2', ['uniform2i', 'uniform2iv'], 2);
rule('INT_VEC3', ['uniform3i', 'uniform3iv'], 3);
rule('INT_VEC4', ['uniform4i', 'uniform4iv'], 4);
rule('UNSIGNED_INT', ['uniform1ui', 'uniform1uiv'], 1);
rule('UNSIGNED_INT_VEC2', ['uniform2ui', 'uniform2uiv'], 2);
rule('UNSIGNED_INT_VEC3', ['uniform3ui', 'uniform3uiv'], 3);
rule('UNSIGNED_INT_VEC4', ['uniform4ui', 'uniform4uiv'], 4);
rule('BOOL', ['uniform1i', 'uniform1iv', 'uniform1f', 'uniform1fv', 'uniform1ui', 'uniform1uiv'], 1);
rule('BOOL_VEC2', ['uniform2i', 'uniform2iv', 'uniform2f', 'uniform2fv', 'uniform2ui', 'uniform2uiv'], 2);
rule('BOOL_VEC3', ['uniform3i', 'uniform3iv', 'uniform3f', 'uniform3fv', 'uniform3ui', 'uniform3uiv'], 3);
rule('BOOL_VEC4', ['uniform4i', 'uniform4iv', 'uniform4f', 'uniform4fv', 'uniform4ui', 'uniform4uiv'], 4);
rule('FLOAT_MAT2', ['uniformMatrix2fv'], 4);
rule('FLOAT_MAT3', ['uniformMatrix3fv'], 9);
rule('FLOAT_MAT4', ['uniformMatrix4fv'], 16);
rule('FLOAT_MAT2x3', ['uniformMatrix2x3fv'], 6);
rule('FLOAT_MAT2x4', ['uniformMatrix2x4fv'], 8);
rule('FLOAT_MAT3x2', ['uniformMatrix3x2fv'], 6);
rule('FLOAT_MAT3x4', ['uniformMatrix3x4fv'], 12);
rule('FLOAT_MAT4x2', ['uniformMatrix4x2fv'], 8);
rule('FLOAT_MAT4x3', ['uniformMatrix4x3fv'], 12);
// sampler: which texture binding it reads, and what kind of numbers it wants in the texture
[['SAMPLER_2D', 'TEXTURE_2D', 'float'], ['SAMPLER_3D', 'TEXTURE_3D', 'float'], ['SAMPLER_CUBE', 'TEXTURE_CUBE_MAP', 'float'],
    ['SAMPLER_2D_SHADOW', 'TEXTURE_2D', 'shadow'], ['SAMPLER_2D_ARRAY', 'TEXTURE_2D_ARRAY', 'float'],
    ['SAMPLER_2D_ARRAY_SHADOW', 'TEXTURE_2D_ARRAY', 'shadow'], ['SAMPLER_CUBE_SHADOW', 'TEXTURE_CUBE_MAP', 'shadow'],
    ['INT_SAMPLER_2D', 'TEXTURE_2D', 'int'], ['INT_SAMPLER_3D', 'TEXTURE_3D', 'int'], ['INT_SAMPLER_CUBE', 'TEXTURE_CUBE_MAP', 'int'],
    ['INT_SAMPLER_2D_ARRAY', 'TEXTURE_2D_ARRAY', 'int'], ['UNSIGNED_INT_SAMPLER_2D', 'TEXTURE_2D', 'uint'],
    ['UNSIGNED_INT_SAMPLER_3D', 'TEXTURE_3D', 'uint'], ['UNSIGNED_INT_SAMPLER_CUBE', 'TEXTURE_CUBE_MAP', 'uint'],
    ['UNSIGNED_INT_SAMPLER_2D_ARRAY', 'TEXTURE_2D_ARRAY', 'uint']].forEach(function (s) {
    rule(s[0], ['uniform1i', 'uniform1iv'], 1, { target: s[1], wants: s[2] });
});

// ---- glslangValidator, with a memory so each source is only checked once

// The shader files go in a temporary folder that is removed when the run ends.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-suit-test-'));
process.on('exit', function () {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch (e) { /* the system clears it one day */ }
});
let fileCount = 0;
const compileMemory = new Map();
const linkMemory = new Map();
const counts = { compiles: 0, links: 0 };

function tempFile(source, ext) {
    const file = path.join(scratch, 's' + (fileCount++) + '.' + ext);
    fs.writeFileSync(file, source);
    return file;
}

function compileReal(source, stage) {
    const key = stage + '\n' + source;
    if (compileMemory.has(key)) { return compileMemory.get(key); }
    const file = tempFile(source, stage);
    const r = cp.spawnSync('glslangValidator', [file], { encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    // keep the lines a browser would give: the errors, not the file name and the summary
    const log = out.split('\n').filter(function (l) { return /^(ERROR|WARNING): \d+:/.test(l); }).join('\n');
    const res = { ok: r.status === 0, log: r.status === 0 ? '' : (log || out.trim()) };
    compileMemory.set(key, res);
    return res;
}

function linkReal(vertex, fragment) {
    const key = vertex + '\n\u0001\n' + fragment;
    if (linkMemory.has(key)) { return linkMemory.get(key); }
    const v = tempFile(vertex, 'vert'), f = tempFile(fragment, 'frag');
    const r = cp.spawnSync('glslangValidator', ['-l', '-q', v, f], { encoding: 'utf8' });
    const out = (r.stdout || '') + (r.stderr || '');
    const res = { ok: r.status === 0, log: '', uniforms: [], blocks: 0 };
    if (!res.ok) {
        res.log = out.split('\n').filter(function (l) { return /^ERROR/.test(l); }).join('\n') || out.trim();
    } else {
        let on = '';
        out.split('\n').forEach(function (line) {
            if (/^Uniform reflection:/.test(line)) { on = 'uniforms'; return; }
            if (/^Uniform block reflection:/.test(line)) { on = 'blocks'; return; }
            if (on && !line.trim()) { on = ''; return; }
            if (on === 'blocks') { res.blocks += 1; return; }
            if (on !== 'uniforms') { return; }
            const m = /^(.+?): offset (-?\d+), type ([0-9a-f]+), size (\d+),/.exec(line);
            // a uniform inside a block is listed like any other, and it has no location
            if (m) { res.uniforms.push({ name: m[1], type: parseInt(m[3], 16), size: parseInt(m[4], 10), noLocation: parseInt(m[2], 10) >= 0 }); }
        });
    }
    linkMemory.set(key, res);
    return res;
}

// ---- the context

function createContext(canvas, attrs, options) {
    options = options || {};
    const gl = {};
    Object.keys(C).forEach(function (k) { gl[k] = C[k]; });

    const mistakes = [];            // every broken rule, as text
    const ops = [];                 // what was drawn, cleared, read, in order
    let glError = C.NO_ERROR;
    let generation = 1;
    let isLost = false;
    let nextId = 1;
    let st;

    function fresh() {
        st = {
            program: null, vao: null, arrayBuffer: null, active: 0,
            units: [], drawFbo: null, readFbo: null,
            viewport: [0, 0, canvas.width, canvas.height], viewportSet: false,
            clearColor: [0, 0, 0, 0],
            unpack: { flipY: false, premultiply: false, colorspace: C.BROWSER_DEFAULT_WEBGL, alignment: 4 },
            enabled: new Set([C.DITHER]),
            colorMask: [true, true, true, true]
        };
        for (let i = 0; i < (options.maxUnits || 32); i++) { st.units.push({}); }
    }
    fresh();

    function mistake(text, code) {
        mistakes.push(text);
        if (glError === C.NO_ERROR) { glError = code || C.INVALID_OPERATION; }
    }

    const registry = new Map();     // id -> every object this context ever made

    function make(kind, more) {
        const o = Object.assign({ kind: kind, id: nextId++, generation: generation, deleted: false }, more || {});
        registry.set(o.id, o);
        return o;
    }

    // an object handed to a call: it has to be of the right kind, alive, and of this context life
    function good(o, kind, what) {
        if (o === null || o === undefined) { return false; }
        if (typeof o !== 'object' || o.kind !== kind) { mistake(what + ': not a ' + kind, C.INVALID_OPERATION); return false; }
        if (o.generation !== generation) { mistake(what + ': a ' + kind + ' from before the context was lost'); return false; }
        if (o.deleted) { mistake(what + ': a deleted ' + kind); return false; }
        return true;
    }

    function guard(name, fn, whenLost) {
        gl[name] = function () {
            if (isLost) { return whenLost === undefined ? undefined : whenLost; }
            return fn.apply(null, arguments);
        };
    }

    function fboName(fbo) { return fbo ? 'fbo' + fbo.id : 'canvas'; }

    function fboStatus(fbo) {
        if (!fbo) { return C.FRAMEBUFFER_COMPLETE; }
        const t = fbo.color;
        if (!t) { return C.FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT; }
        if (t.deleted || !t.w || !t.h) { return C.FRAMEBUFFER_INCOMPLETE_ATTACHMENT; }
        if (t.format !== C.RGBA8) { return C.FRAMEBUFFER_INCOMPLETE_ATTACHMENT; }       // R16F can't be drawn into without an extension
        return C.FRAMEBUFFER_COMPLETE;
    }

    // ---- state
    guard('isContextLost', function () { return false; });
    gl.isContextLost = function () { return isLost; };
    guard('getError', function () { const e = glError; glError = C.NO_ERROR; return e; }, C.CONTEXT_LOST_WEBGL);
    guard('getExtension', function () { return null; }, null);
    guard('getParameter', function (p) {
        if (p === C.MAX_COMBINED_TEXTURE_IMAGE_UNITS) { return st.units.length; }
        if (p === C.MAX_TEXTURE_SIZE) { return options.maxSize || 4096; }
        mistake('getParameter: the mock does not know ' + p, C.INVALID_ENUM);
        return null;
    }, null);
    guard('enable', function (cap) { st.enabled.add(cap); });
    guard('disable', function (cap) { st.enabled.delete(cap); });
    guard('colorMask', function (r, g, b, a) { st.colorMask = [!!r, !!g, !!b, !!a]; });
    guard('clearColor', function (r, g, b, a) { st.clearColor = [r, g, b, a]; });
    guard('viewport', function (x, y, w, h) {
        if (!(w >= 0 && h >= 0)) { mistake('viewport: a negative size', C.INVALID_VALUE); return; }
        st.viewport = [x, y, w, h];
        st.viewportSet = true;
    });
    guard('pixelStorei', function (name, value) {
        if (name === C.UNPACK_FLIP_Y_WEBGL) { st.unpack.flipY = !!value; }
        else if (name === C.UNPACK_PREMULTIPLY_ALPHA_WEBGL) { st.unpack.premultiply = !!value; }
        else if (name === C.UNPACK_COLORSPACE_CONVERSION_WEBGL) {
            if (value !== C.NONE && value !== C.BROWSER_DEFAULT_WEBGL) { mistake('pixelStorei: bad colour space value', C.INVALID_VALUE); }
            st.unpack.colorspace = value;
        } else if (name === C.UNPACK_ALIGNMENT) { st.unpack.alignment = value; }
        else { mistake('pixelStorei: the mock does not know ' + name, C.INVALID_ENUM); }
    });

    // ---- textures
    guard('createTexture', function () {
        return make('texture', {
            target: null, w: 0, h: 0, format: null, immutable: false, mips: false,
            min: C.NEAREST_MIPMAP_LINEAR, mag: C.LINEAR, wrapS: C.REPEAT, wrapT: C.REPEAT,
            version: 0,         // goes up each time its content changes
            source: null,       // the picture element it was filled from
            bottomFirst: null,  // true when the bottom row of the picture went in first
            flags: null,        // the unpack flags at the time it was filled from an element
            data: null,         // the numbers of the last upload from an array
            uploads: 0,
            content: null       // what last wrote into it when it is a draw target
        });
    }, null);
    guard('deleteTexture', function (t) {
        if (!t) { return; }
        if (t.generation !== generation || t.deleted) { return; }
        t.deleted = true;
        st.units.forEach(function (u) { Object.keys(u).forEach(function (k) { if (u[k] === t) { u[k] = null; } }); });
    });
    guard('activeTexture', function (e) {
        const n = e - C.TEXTURE0;
        if (!(n >= 0 && n < st.units.length)) { mistake('activeTexture: unit ' + n + ' does not exist', C.INVALID_ENUM); return; }
        st.active = n;
    });
    guard('bindTexture', function (target, t) {
        if (target !== C.TEXTURE_2D) { mistake('bindTexture: the mock only knows TEXTURE_2D', C.INVALID_ENUM); return; }
        if (t !== null && !good(t, 'texture', 'bindTexture')) { return; }
        if (t) {
            if (t.target !== null && t.target !== target) { mistake('bindTexture: a texture bound to two kinds of target'); return; }
            t.target = target;
        }
        st.units[st.active][target] = t;
    });
    function bound(what) {
        const t = st.units[st.active][C.TEXTURE_2D];
        if (!t) { mistake(what + ': no texture bound on the active unit'); return null; }
        return t;
    }
    guard('texParameteri', function (target, name, value) {
        const t = bound('texParameteri');
        if (!t) { return; }
        if (name === C.TEXTURE_MIN_FILTER) { t.min = value; }
        else if (name === C.TEXTURE_MAG_FILTER) { t.mag = value; }
        else if (name === C.TEXTURE_WRAP_S) { t.wrapS = value; }
        else if (name === C.TEXTURE_WRAP_T) { t.wrapT = value; }
        else { mistake('texParameteri: the mock does not know ' + name, C.INVALID_ENUM); }
    });
    function formatOk(internal, format, type) {
        if (internal === C.RGBA8) { return format === C.RGBA && type === C.UNSIGNED_BYTE; }
        if (internal === C.R16F) { return format === C.RED && (type === C.FLOAT || type === C.HALF_FLOAT); }
        if (internal === C.R32F) { return format === C.RED && type === C.FLOAT; }
        return false;
    }
    function components(format) { return format === C.RGBA ? 4 : 1; }
    function sizeOk(w, h, what) {
        const max = options.maxSize || 4096;
        if (!(w > 0 && h > 0 && w <= max && h <= max && Number.isInteger(w) && Number.isInteger(h))) {
            mistake(what + ': bad size ' + w + ' x ' + h, C.INVALID_VALUE);
            return false;
        }
        return true;
    }
    guard('texStorage2D', function (target, levels, internal, w, h) {
        const t = bound('texStorage2D');
        if (!t) { return; }
        if (t.immutable) { mistake('texStorage2D: the texture already has fixed storage'); return; }
        if (levels !== 1) { mistake('texStorage2D: the mock expects one level'); return; }
        if (internal !== C.RGBA8 && internal !== C.R16F && internal !== C.R32F) { mistake('texStorage2D: format the mock does not know', C.INVALID_ENUM); return; }
        if (!sizeOk(w, h, 'texStorage2D')) { return; }
        t.w = w; t.h = h; t.format = internal; t.immutable = true; t.version += 1;
        t.content = { kind: 'zero' };
    });
    function isElement(x) { return x !== null && typeof x === 'object' && !ArrayBuffer.isView(x); }
    function elementSize(el) {
        return { w: el.naturalWidth || el.videoWidth || el.width || 0, h: el.naturalHeight || el.videoHeight || el.height || 0 };
    }
    guard('texImage2D', function () {
        const a = arguments;
        const t = bound('texImage2D');
        if (!t) { return; }
        if (a[0] !== C.TEXTURE_2D || a[1] !== 0) { mistake('texImage2D: the mock expects TEXTURE_2D, level 0'); return; }
        if (t.immutable) { mistake('texImage2D: the texture has fixed storage'); return; }
        if (a.length === 6) {
            const el = a[5];
            if (!isElement(el)) { mistake('texImage2D: not a picture'); return; }
            if (el.refuse) { const e = new Error('The picture is from somewhere else'); e.name = 'SecurityError'; throw e; }
            if (!formatOk(a[2], a[3], a[4])) { mistake('texImage2D: format, type and inner format do not go together'); return; }
            const size = elementSize(el);
            if (!sizeOk(size.w, size.h, 'texImage2D')) { return; }
            t.w = size.w; t.h = size.h; t.format = a[2]; t.version += 1; t.uploads += 1;
            t.source = el;
            t.flags = { flipY: st.unpack.flipY, premultiply: st.unpack.premultiply, colorspace: st.unpack.colorspace };
            // some browsers flip an ImageBitmap when asked, some never do
            const bitmap = typeof ImageBitmap === 'function' && el instanceof ImageBitmap;
            t.bottomFirst = bitmap && !options.bitmapHonoursFlip ? false : st.unpack.flipY;
            t.straightAlpha = !st.unpack.premultiply;
            t.data = null;
            t.content = { kind: 'picture' };
            return;
        }
        if (a.length === 9) {
            if (a[5] !== 0) { mistake('texImage2D: border has to be 0', C.INVALID_VALUE); return; }
            if (!formatOk(a[2], a[6], a[7])) { mistake('texImage2D: format, type and inner format do not go together'); return; }
            if (!sizeOk(a[3], a[4], 'texImage2D')) { return; }
            const data = a[8];
            if (data !== null) {
                if (!ArrayBuffer.isView(data)) { mistake('texImage2D: the pixels are not a typed array'); return; }
                if (data.length < a[3] * a[4] * components(a[6])) { mistake('texImage2D: not enough pixels'); return; }
                if (st.unpack.flipY) { mistake('texImage2D: pixels from an array while the flip flag is still on'); }
            }
            t.w = a[3]; t.h = a[4]; t.format = a[2]; t.version += 1; t.uploads += 1;
            t.source = null; t.bottomFirst = null; t.flags = null;
            t.data = data ? Array.prototype.slice.call(data, 0, Math.min(data.length, 4096)) : null;
            t.content = { kind: data ? 'data' : 'zero' };
            return;
        }
        mistake('texImage2D: a call shape the mock does not know (' + a.length + ' arguments)');
    });
    guard('texSubImage2D', function () {
        const a = arguments;
        const t = bound('texSubImage2D');
        if (!t) { return; }
        if (a.length !== 9 || a[0] !== C.TEXTURE_2D || a[1] !== 0) { mistake('texSubImage2D: a call shape the mock does not know'); return; }
        if (!t.w) { mistake('texSubImage2D: the texture has no storage yet'); return; }
        if (a[2] < 0 || a[3] < 0 || a[2] + a[4] > t.w || a[3] + a[5] > t.h) { mistake('texSubImage2D: outside the texture', C.INVALID_VALUE); return; }
        if (!formatOk(t.format, a[6], a[7])) { mistake('texSubImage2D: format and type do not go with the texture'); return; }
        const data = a[8];
        if (!ArrayBuffer.isView(data)) { mistake('texSubImage2D: the pixels are not a typed array'); return; }
        if (a[7] === C.FLOAT && !(data instanceof Float32Array)) { mistake('texSubImage2D: FLOAT pixels need a Float32Array'); return; }
        if (data.length < a[4] * a[5] * components(a[6])) { mistake('texSubImage2D: not enough pixels'); return; }
        if (st.unpack.flipY) { mistake('texSubImage2D: pixels from an array while the flip flag is still on'); }
        t.version += 1; t.uploads += 1;
        t.data = Array.prototype.slice.call(data, 0, Math.min(data.length, 4096));
        t.content = { kind: 'data' };
    });

    // ---- framebuffers
    guard('createFramebuffer', function () { return make('framebuffer', { color: null }); }, null);
    guard('deleteFramebuffer', function (f) {
        if (!f || f.generation !== generation || f.deleted) { return; }
        f.deleted = true;
        if (st.drawFbo === f) { st.drawFbo = null; }
        if (st.readFbo === f) { st.readFbo = null; }
    });
    guard('bindFramebuffer', function (target, f) {
        if (f !== null && !good(f, 'framebuffer', 'bindFramebuffer')) { return; }
        if (target === C.FRAMEBUFFER || target === C.DRAW_FRAMEBUFFER) {
            if (st.drawFbo !== f) { st.viewportSet = false; }      // a new place to draw: the viewport has to be set for it
            st.drawFbo = f;
        }
        if (target === C.FRAMEBUFFER || target === C.READ_FRAMEBUFFER) { st.readFbo = f; }
        if (target !== C.FRAMEBUFFER && target !== C.DRAW_FRAMEBUFFER && target !== C.READ_FRAMEBUFFER) {
            mistake('bindFramebuffer: bad target', C.INVALID_ENUM);
        }
    });
    guard('framebufferTexture2D', function (target, attachment, textarget, t, level) {
        const f = target === C.READ_FRAMEBUFFER ? st.readFbo : st.drawFbo;
        if (!f) { mistake('framebufferTexture2D: the canvas takes no attachment'); return; }
        if (attachment !== C.COLOR_ATTACHMENT0 || textarget !== C.TEXTURE_2D || level !== 0) { mistake('framebufferTexture2D: the mock expects colour 0, TEXTURE_2D, level 0'); return; }
        if (t !== null && !good(t, 'texture', 'framebufferTexture2D')) { return; }
        f.color = t;
    });
    guard('checkFramebufferStatus', function (target) {
        return fboStatus(target === C.READ_FRAMEBUFFER ? st.readFbo : st.drawFbo);
    }, C.FRAMEBUFFER_COMPLETE);
    guard('clear', function (mask) {
        if (mask !== C.COLOR_BUFFER_BIT) { mistake('clear: the mock expects the colour bit only'); }
        if (fboStatus(st.drawFbo) !== C.FRAMEBUFFER_COMPLETE) { mistake('clear: the framebuffer is not complete', C.INVALID_FRAMEBUFFER_OPERATION); return; }
        if (st.drawFbo) {
            st.drawFbo.color.version += 1;
            st.drawFbo.color.content = { kind: 'clear', color: st.clearColor.slice() };
        }
        ops.push({ op: 'clear', target: fboName(st.drawFbo), color: st.clearColor.slice(), texture: st.drawFbo ? st.drawFbo.color.id : 0 });
    });
    guard('readPixels', function (x, y, w, h, format, type, out) {
        if (fboStatus(st.readFbo) !== C.FRAMEBUFFER_COMPLETE) { mistake('readPixels: the framebuffer is not complete', C.INVALID_FRAMEBUFFER_OPERATION); return; }
        if (format !== C.RGBA || type !== C.UNSIGNED_BYTE || !(out instanceof Uint8Array) || out.length < w * h * 4) {
            mistake('readPixels: the mock expects RGBA bytes into a Uint8Array that is big enough');
            return;
        }
        const px = options.pixel ? options.pixel(st.readFbo ? st.readFbo.color : null, x, y) : [0, 0, 0, 0];
        for (let i = 0; i < w * h * 4; i++) { out[i] = px[i % 4]; }
        ops.push({ op: 'read', target: fboName(st.readFbo), texture: st.readFbo ? st.readFbo.color.id : 0, x: x, y: y, w: w, h: h });
    });
    guard('blitFramebuffer', function (sx0, sy0, sx1, sy1, dx0, dy0, dx1, dy1, mask, filter) {
        if (fboStatus(st.readFbo) !== C.FRAMEBUFFER_COMPLETE || fboStatus(st.drawFbo) !== C.FRAMEBUFFER_COMPLETE) {
            mistake('blitFramebuffer: a framebuffer is not complete', C.INVALID_FRAMEBUFFER_OPERATION);
            return;
        }
        if (!st.readFbo || !st.drawFbo) { mistake('blitFramebuffer: the mock expects two framebuffers of its own'); return; }
        if (st.readFbo.color === st.drawFbo.color) { mistake('blitFramebuffer: reading and writing the same texture'); return; }
        if (st.enabled.has(C.SCISSOR_TEST)) { mistake('blitFramebuffer: the scissor test is on'); }
        const src = st.readFbo.color, dst = st.drawFbo.color;
        if (Math.abs(sx1 - sx0) !== src.w || Math.abs(sy1 - sy0) !== src.h || Math.abs(dx1 - dx0) !== dst.w || Math.abs(dy1 - dy0) !== dst.h) {
            mistake('blitFramebuffer: the mock expects whole pictures');
        }
        if (src.w !== dst.w || src.h !== dst.h) { mistake('blitFramebuffer: sizes differ, the copy would not be exact'); }
        const turned = ((sy1 - sy0) > 0) !== ((dy1 - dy0) > 0);
        const mirrored = ((sx1 - sx0) > 0) !== ((dx1 - dx0) > 0);
        if (mirrored) { mistake('blitFramebuffer: the copy is mirrored left to right'); }
        dst.version += 1;
        dst.source = src.source;
        dst.flags = src.flags;
        dst.straightAlpha = src.straightAlpha;
        dst.bottomFirst = turned ? !src.bottomFirst : src.bottomFirst;
        dst.content = { kind: 'picture' };
        ops.push({ op: 'copy', from: src.id, to: dst.id, turned: turned, filter: filter });
    });

    // ---- shaders and programs
    guard('createShader', function (type) {
        if (type !== C.VERTEX_SHADER && type !== C.FRAGMENT_SHADER) { mistake('createShader: bad type', C.INVALID_ENUM); return null; }
        return make('shader', { type: type, source: '', compiled: false, ok: false, log: '' });
    }, null);
    guard('shaderSource', function (s, source) { if (good(s, 'shader', 'shaderSource')) { s.source = String(source); } });
    guard('compileShader', function (s) {
        if (!good(s, 'shader', 'compileShader')) { return; }
        counts.compiles += 1;
        const r = compileReal(s.source, s.type === C.VERTEX_SHADER ? 'vert' : 'frag');
        s.compiled = true; s.ok = r.ok; s.log = r.log;
        if (options.onCompile) { options.onCompile(s); }
    });
    guard('getShaderParameter', function (s, p) {
        if (!good(s, 'shader', 'getShaderParameter')) { return null; }
        if (p === C.COMPILE_STATUS) { return s.ok; }
        mistake('getShaderParameter: the mock does not know ' + p, C.INVALID_ENUM);
        return null;
    }, null);
    guard('getShaderInfoLog', function (s) { return good(s, 'shader', 'getShaderInfoLog') ? s.log : null; }, null);
    guard('deleteShader', function (s) { if (s && s.generation === generation) { s.deleted = true; } });
    guard('createProgram', function () {
        return make('program', { shaders: [], attribs: {}, linked: false, ok: false, log: '', uniforms: [], values: {}, writes: {} });
    }, null);
    guard('attachShader', function (p, s) {
        if (!good(p, 'program', 'attachShader')) { return; }
        if (!s || s.kind !== 'shader' || s.generation !== generation) { mistake('attachShader: not a shader of this context'); return; }
        p.shaders.push(s);
    });
    guard('detachShader', function (p, s) { if (good(p, 'program', 'detachShader')) { p.shaders = p.shaders.filter(function (x) { return x !== s; }); } });
    guard('bindAttribLocation', function (p, index, name) { if (good(p, 'program', 'bindAttribLocation')) { p.attribs[name] = index; } });
    guard('linkProgram', function (p) {
        if (!good(p, 'program', 'linkProgram')) { return; }
        counts.links += 1;
        const v = p.shaders.filter(function (s) { return s.type === C.VERTEX_SHADER; })[0];
        const f = p.shaders.filter(function (s) { return s.type === C.FRAGMENT_SHADER; })[0];
        p.linked = true; p.ok = false; p.uniforms = []; p.blocks = 0; p.values = {}; p.writes = {};
        if (!v || !f) { p.log = 'a stage is missing'; return; }
        if (!v.ok || !f.ok) { p.log = 'a shader did not compile'; return; }
        const r = linkReal(v.source, f.source);
        p.ok = r.ok; p.log = r.log;
        p.vertexSource = v.source; p.fragmentSource = f.source;
        p.blocks = r.blocks;
        p.uniforms = r.uniforms.map(function (u) {
            // a real driver names an array with [0] at its end
            return { name: u.size > 1 ? u.name + '[0]' : u.name, base: u.name, type: u.type, size: u.size, noLocation: u.noLocation };
        });
        if (options.extraUniforms) { p.uniforms = p.uniforms.concat(options.extraUniforms(p) || []); }
        if (p.attribs.in_position !== 0) { mistake('linkProgram: in_position is not tied to attribute 0'); }
    });
    guard('getProgramParameter', function (p, name) {
        if (!good(p, 'program', 'getProgramParameter')) { return null; }
        if (name === C.LINK_STATUS) { return p.ok; }
        if (name === C.ACTIVE_UNIFORMS) { return p.uniforms.length; }
        if (name === C.ACTIVE_UNIFORM_BLOCKS) { return p.blocks || 0; }
        mistake('getProgramParameter: the mock does not know ' + name, C.INVALID_ENUM);
        return null;
    }, null);
    guard('getProgramInfoLog', function (p) { return good(p, 'program', 'getProgramInfoLog') ? p.log : null; }, null);
    guard('deleteProgram', function (p) {
        if (!p || p.generation !== generation || p.deleted) { return; }
        p.deleted = true;
        if (st.program === p) { st.program = null; }
    });
    guard('useProgram', function (p) {
        if (p !== null && !good(p, 'program', 'useProgram')) { return; }
        if (p && !p.ok) { mistake('useProgram: the program is not linked'); return; }
        st.program = p;
    });
    guard('getActiveUniform', function (p, i) {
        if (!good(p, 'program', 'getActiveUniform')) { return null; }
        const u = p.uniforms[i];
        if (!u) { mistake('getActiveUniform: no uniform ' + i, C.INVALID_VALUE); return null; }
        return { name: u.name, type: u.type, size: u.size };
    }, null);
    guard('getUniformLocation', function (p, name) {
        if (!good(p, 'program', 'getUniformLocation')) { return null; }
        const base = String(name).replace(/\[0\]$/, '');
        const u = p.uniforms.filter(function (x) { return x.base === base; })[0];
        if (!u || u.noLocation) { return null; }
        return { kind: 'location', program: p, uniform: u };
    }, null);

    function writeUniform(call, loc, value, matrix) {
        if (loc === null || loc === undefined) { return; }                  // GL ignores a null location
        if (loc.kind !== 'location') { mistake(call + ': not a location'); return; }
        if (loc.program !== st.program) { mistake(call + ': ' + loc.uniform.base + ' belongs to a program that is not in use'); return; }
        const u = loc.uniform, r = UNIFORM_RULES[u.type];
        if (!r) { mistake(call + ': the mock does not know the type of ' + u.base); return; }
        if (r.calls.indexOf(call) < 0) {
            mistake(call + ': wrong call for ' + u.base + ' which is ' + r.type);
            return;
        }
        const vector = /v$/.test(call);
        let numbers;
        if (vector) {
            if (!(Array.isArray(value) || ArrayBuffer.isView(value))) { mistake(call + ': ' + u.base + ' needs a list'); return; }
            numbers = Array.prototype.slice.call(value);
            if (numbers.length === 0 || numbers.length % r.count !== 0 || numbers.length > r.count * u.size) {
                mistake(call + ': ' + numbers.length + ' numbers for ' + u.base + ' which holds ' + (r.count * u.size), C.INVALID_VALUE);
                return;
            }
        } else {
            numbers = Array.prototype.slice.call(value);
            if (numbers.length !== r.count) { mistake(call + ': wrong number of values for ' + u.base); return; }
        }
        for (let i = 0; i < numbers.length; i++) {
            if (typeof numbers[i] !== 'number') { mistake(call + ': ' + u.base + ' got something that is not a number'); return; }
            if ((r.type.indexOf('INT') >= 0 || r.sampler) && !Number.isInteger(numbers[i])) { mistake(call + ': ' + u.base + ' got a fraction'); return; }
        }
        if (r.sampler) {
            for (let i = 0; i < numbers.length; i++) {
                if (!(numbers[i] >= 0 && numbers[i] < st.units.length)) { mistake(call + ': sampler ' + u.base + ' pointed at unit ' + numbers[i], C.INVALID_VALUE); return; }
            }
        }
        if (matrix !== undefined && matrix !== false) { mistake(call + ': transpose has to be false', C.INVALID_VALUE); return; }
        loc.program.values[u.base] = numbers;
        loc.program.writes[u.base] = (loc.program.writes[u.base] || 0) + 1;
    }
    ['uniform1f', 'uniform2f', 'uniform3f', 'uniform4f', 'uniform1i', 'uniform2i', 'uniform3i', 'uniform4i',
        'uniform1ui', 'uniform2ui', 'uniform3ui', 'uniform4ui'].forEach(function (call) {
        guard(call, function (loc) { writeUniform(call, loc, Array.prototype.slice.call(arguments, 1)); });
    });
    ['uniform1fv', 'uniform2fv', 'uniform3fv', 'uniform4fv', 'uniform1iv', 'uniform2iv', 'uniform3iv', 'uniform4iv',
        'uniform1uiv', 'uniform2uiv', 'uniform3uiv', 'uniform4uiv'].forEach(function (call) {
        guard(call, function (loc, value) { writeUniform(call, loc, value); });
    });
    ['uniformMatrix2fv', 'uniformMatrix3fv', 'uniformMatrix4fv', 'uniformMatrix2x3fv', 'uniformMatrix2x4fv',
        'uniformMatrix3x2fv', 'uniformMatrix3x4fv', 'uniformMatrix4x2fv', 'uniformMatrix4x3fv'].forEach(function (call) {
        guard(call, function (loc, transpose, value) { writeUniform(call, loc, value, transpose); });
    });

    // ---- shapes
    guard('createBuffer', function () { return make('buffer', { data: null }); }, null);
    guard('deleteBuffer', function (b) { if (b && b.generation === generation) { b.deleted = true; if (st.arrayBuffer === b) { st.arrayBuffer = null; } } });
    guard('bindBuffer', function (target, b) {
        if (target !== C.ARRAY_BUFFER) { mistake('bindBuffer: the mock only knows ARRAY_BUFFER', C.INVALID_ENUM); return; }
        if (b !== null && !good(b, 'buffer', 'bindBuffer')) { return; }
        st.arrayBuffer = b;
    });
    guard('bufferData', function (target, data) {
        if (!st.arrayBuffer) { mistake('bufferData: no buffer bound'); return; }
        if (!(data instanceof Float32Array)) { mistake('bufferData: the mock expects a Float32Array'); return; }
        st.arrayBuffer.data = Array.prototype.slice.call(data);
    });
    guard('createVertexArray', function () { return make('vao', { enabled: {}, pointers: {} }); }, null);
    guard('deleteVertexArray', function (v) { if (v && v.generation === generation) { v.deleted = true; if (st.vao === v) { st.vao = null; } } });
    guard('bindVertexArray', function (v) {
        if (v !== null && !good(v, 'vao', 'bindVertexArray')) { return; }
        st.vao = v;
    });
    guard('enableVertexAttribArray', function (i) {
        if (!st.vao) { mistake('enableVertexAttribArray: no vertex array bound'); return; }
        st.vao.enabled[i] = true;
    });
    guard('vertexAttribPointer', function (i, size, type, normalized, stride, offset) {
        if (!st.vao) { mistake('vertexAttribPointer: no vertex array bound'); return; }
        if (!st.arrayBuffer) { mistake('vertexAttribPointer: no buffer bound'); return; }
        if (type !== C.FLOAT) { mistake('vertexAttribPointer: the mock expects floats'); return; }
        st.vao.pointers[i] = { buffer: st.arrayBuffer, size: size, stride: stride, offset: offset };
    });

    guard('drawArrays', function (mode, first, count) {
        const p = st.program;
        const where = fboName(st.drawFbo);
        if (!p) { mistake('drawArrays: no program in use'); return; }
        if (p.deleted || p.generation !== generation) { mistake('drawArrays: the program is gone'); return; }
        if (!st.vao) { mistake('drawArrays: no vertex array bound'); return; }
        // the mock has no uniform buffers, so a block can never have one behind it
        if (p.blocks) { mistake('drawArrays: a uniform block of the program has no buffer behind it', C.INVALID_OPERATION); return; }
        const ptr = st.vao.pointers[0];
        if (!st.vao.enabled[0] || !ptr) { mistake('drawArrays: attribute 0 has no data'); return; }
        if (ptr.buffer.deleted) { mistake('drawArrays: the vertex buffer is deleted'); return; }
        if ((first + count) * ptr.size > ptr.buffer.data.length) { mistake('drawArrays: more corners than the buffer holds'); return; }
        if (fboStatus(st.drawFbo) !== C.FRAMEBUFFER_COMPLETE) { mistake('drawArrays: the framebuffer is not complete', C.INVALID_FRAMEBUFFER_OPERATION); return; }
        if (!st.viewportSet) { mistake('drawArrays into ' + where + ': the viewport was not set for this target'); }
        [C.BLEND, C.DEPTH_TEST, C.STENCIL_TEST, C.SCISSOR_TEST, C.CULL_FACE, C.DITHER].forEach(function (cap) {
            if (st.enabled.has(cap)) { mistake('drawArrays: capability ' + cap.toString(16) + ' is on, the suit never has it on'); }
        });
        if (st.colorMask.indexOf(false) >= 0) { mistake('drawArrays: a colour channel is masked'); }
        if (st.unpack.flipY || st.unpack.premultiply || st.unpack.colorspace !== C.BROWSER_DEFAULT_WEBGL) {
            mistake('drawArrays: the unpack flags were left changed');
        }

        // what every sampler of the program reads
        const reads = {}, byUnit = {};
        let failed = false;
        p.uniforms.forEach(function (u) {
            const r = UNIFORM_RULES[u.type];
            if (!r || !r.sampler) { return; }
            const units = p.values[u.base] || [0];
            for (let e = 0; e < u.size; e++) {
                const unit = units[e] === undefined ? 0 : units[e];
                if (byUnit[unit] !== undefined && byUnit[unit] !== u.type) {
                    mistake('drawArrays: two kinds of sampler read unit ' + unit + ' (' + u.base + ')');
                    failed = true;
                }
                byUnit[unit] = u.type;
                const t = st.units[unit][C[r.sampler.target]] || null;
                const label = u.size > 1 ? u.base + '[' + e + ']' : u.base;
                reads[label] = { unit: unit, texture: t ? t.id : 0, version: t ? t.version : 0, content: t ? t.content : null };
                if (!t) {
                    if (u.type === C.SAMPLER_2D) { mistake('drawArrays: sampler ' + label + ' reads unit ' + unit + ' where no texture is bound'); }
                    continue;
                }
                if (t.deleted) { mistake('drawArrays: sampler ' + label + ' reads a deleted texture'); }
                if (st.drawFbo && st.drawFbo.color === t) {
                    mistake('drawArrays into ' + where + ': sampler ' + label + ' reads the texture that is being drawn into (unit ' + unit + ')');
                    failed = true;
                }
                if (r.sampler.wants !== 'float') {
                    mistake('drawArrays: sampler ' + label + ' is not a plain sampler but a plain texture sits on unit ' + unit);
                    failed = true;
                }
                if (!t.w) { mistake('drawArrays: sampler ' + label + ' reads a texture with no storage'); }
                if (!t.mips && t.min !== C.NEAREST && t.min !== C.LINEAR) { mistake('drawArrays: sampler ' + label + ' reads a texture whose filter needs mipmaps it does not have'); }
                if (t.format === C.R32F && (t.min === C.LINEAR || t.mag === C.LINEAR)) { mistake('drawArrays: sampler ' + label + ' smooths an R32F texture, which needs an extension'); }
            }
        });
        if (failed) { return; }

        const values = {};
        Object.keys(p.values).forEach(function (k) { values[k] = p.values[k].slice(); });
        if (st.drawFbo) {
            st.drawFbo.color.version += 1;
            st.drawFbo.color.content = { kind: 'drawn', by: p.id, reads: reads };
        }
        ops.push({
            op: 'draw', target: where, texture: st.drawFbo ? st.drawFbo.color.id : 0,
            viewport: st.viewport.slice(), program: p.id, mode: mode, first: first, count: count,
            corners: ptr.buffer.data.slice(first * ptr.size, (first + count) * ptr.size),
            values: values, reads: reads, vertexSource: p.vertexSource, fragmentSource: p.fragmentSource
        });
    });

    gl.drawingBufferWidth = canvas.width;
    gl.drawingBufferHeight = canvas.height;

    // ---- for the tests
    gl.mock = {
        attrs: attrs,
        mistakes: mistakes,
        ops: ops,
        counts: counts,
        state: function () { return st; },
        takeOps: function () { return ops.splice(0, ops.length); },
        takeMistakes: function () { return mistakes.splice(0, mistakes.length); },
        lose: function () { isLost = true; },
        restore: function () { isLost = false; generation += 1; glError = C.NO_ERROR; fresh(); },
        generation: function () { return generation; },
        object: function (id) { return registry.get(id); },
        objects: function (kind) {
            return Array.from(registry.values()).filter(function (o) { return !kind || o.kind === kind; });
        },
        // the ones that are alive in this life of the context
        alive: function (kind) {
            return Array.from(registry.values()).filter(function (o) {
                return o.kind === kind && !o.deleted && o.generation === generation;
            });
        },
        options: options
    };
    return gl;
}

function createCanvas(options) {
    const listeners = {};
    const canvas = {
        width: 300, height: 150, gl: null,
        getContext: function (type, attrs) {
            if (type !== 'webgl2' || (options && options.noWebgl)) { return null; }
            if (!canvas.gl) { canvas.gl = createContext(canvas, attrs, options); }
            return canvas.gl;
        },
        addEventListener: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        removeEventListener: function (name, fn) {
            listeners[name] = (listeners[name] || []).filter(function (f) { return f !== fn; });
        },
        fire: function (name, event) {
            (listeners[name] || []).slice().forEach(function (fn) { fn(event); });
        },
        listenerCount: function (name) { return (listeners[name] || []).length; }
    };
    return canvas;
}

module.exports = { C: C, createCanvas: createCanvas, compileReal: compileReal, linkReal: linkReal, counts: counts, scratch: scratch };
