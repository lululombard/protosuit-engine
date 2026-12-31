// Shader maker, shared base. Every other file hangs its part on the SM object.
// Plain script, no build step. It also loads in Node for the tests.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};

    // ---- what the engine gives a shader (engine/renderer/renderer.py)
    // The types are exact on purpose. A built-in declared with another type
    // compiles, then makes the renderer throw on every frame and both fins freeze.
    SM.engine = {
        size: 720,
        builtins: {
            iTime:       { type: 'float', help: 'seconds since this animation started' },
            frame:       { type: 'int',   help: 'how many frames were drawn so far' },
            iResolution: { type: 'vec2',  help: 'size of the picture in pixels' },
            iBoop:       { type: 'float', help: '0 to 1, eases up while booped and back down after' },
            iBoopTime:   { type: 'float', help: 's since the last boop started (-1 = never)' },
            iFace:       { type: 'float', help: 'which face the visor shows (0 to 12)' },
            iFacePrev:   { type: 'float', help: 'the face before this one' },
            iFaceTime:   { type: 'float', help: 's since the face changed' },
            iSensors:    { type: 'vec4',  help: 'head: temperature C, humidity %, fan %, fan rpm (-1 = not known yet)' },
            iSystem:     { type: 'vec4',  help: 'Pi: cpu %, temperature C, memory %, fan % (-1 = not known yet)' },
            iDate:       { type: 'vec4',  help: 'year, month 1 to 12, day, seconds since midnight' }
        },
        // sampler the engine fills by itself when the shader reads it
        feedbackSampler: 'prevFrame',
        feedbackUnit: 15,
        firstResourceUnit: 2,
        // names that mean something to the engine, so a suit slider can't use them
        reservedNames: ['iTime', 'frame', 'iResolution', 'iBoop', 'iBoopTime', 'iFace', 'iFacePrev',
            'iFaceTime', 'iSensors', 'iSystem', 'iDate', 'prevFrame', 'bpmPhase', 'in_position', 'v_fragCoord',
            'fragColor'],
        // Shadertoy names the engine never feeds. They stay at 0 on the suit.
        shadertoyNames: ['iMouse', 'iFrame', 'iTimeDelta', 'iFrameRate', 'iSampleRate', 'iChannelTime',
            'iChannelResolution'],
        faces: ['DEFAULT', 'ANGRY', 'DOUBT', 'FROWN', 'STANK', 'SAD', 'AUDIO1', 'AUDIO2', 'CROSS', 'AUDIO3',
            'HEART', 'SMUG', 'XEYES'],
        paths: {
            animations: 'assets/shaders/animations',
            images: 'assets/images',
            video: 'assets/video',
            config: 'config.yaml'
        }
    };

    // ---- small helpers
    var util = SM.util = {};

    util.clamp = function (x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); };
    util.lerp = function (a, b, t) { return a + (b - a) * t; };
    // the engine's ease: a * a * (3 - 2a)
    util.smooth01 = function (a) { a = util.clamp(a, 0, 1); return a * a * (3 - 2 * a); };
    util.fract = function (x) { return x - Math.floor(x); };

    // A number as a GLSL float literal: 0.31, 1.0, -0.05. Never an exponent.
    util.fmt = function (x, decimals) {
        if (typeof x !== 'number' || !isFinite(x)) { return '0.0'; }
        var d = decimals === undefined ? 4 : decimals;
        var s = x.toFixed(d);
        if (s.indexOf('.') >= 0) { s = s.replace(/0+$/, ''); }
        if (s.charAt(s.length - 1) === '.') { s += '0'; }
        if (s === '-0.0') { s = '0.0'; }
        return s;
    };

    util.fmtVec = function (v, decimals) {
        return 'vec' + v.length + '(' + v.map(function (c) { return util.fmt(c, decimals); }).join(', ') + ')';
    };

    util.deepClone = function (o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); };

    util.deepEqual = function (a, b) {
        if (a === b) { return true; }
        if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') { return false; }
        if (Array.isArray(a) !== Array.isArray(b)) { return false; }
        var ka = Object.keys(a), kb = Object.keys(b);
        if (ka.length !== kb.length) { return false; }
        for (var i = 0; i < ka.length; i++) {
            if (!Object.prototype.hasOwnProperty.call(b, ka[i]) || !util.deepEqual(a[ka[i]], b[ka[i]])) { return false; }
        }
        return true;
    };

    util.isIdent = function (s) { return typeof s === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(s); };

    // turnSpeed -> "turn speed"
    util.camelToWords = function (s) {
        return String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    };

    // "ring", "turnSpeed" -> "ringTurnSpeed"
    util.joinCamel = function (a, b) {
        a = String(a).replace(/[^A-Za-z0-9]+(.)?/g, function (m, c) { return c ? c.toUpperCase() : ''; });
        b = String(b);
        if (!a) { return b; }
        return a.charAt(0).toLowerCase() + a.slice(1) + b.charAt(0).toUpperCase() + b.slice(1);
    };

    util.rgbToHex = function (rgb) {
        return '#' + rgb.map(function (c) {
            var n = Math.round(util.clamp(c, 0, 1) * 255);
            return (n < 16 ? '0' : '') + n.toString(16);
        }).join('');
    };

    util.hexToRgb = function (hex) {
        var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
        if (!m) { return [1, 1, 1]; }
        return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
    };

    // h, s, v in 0..1 -> [r, g, b] in 0..1
    util.hsvToRgb = function (h, s, v) {
        h = util.fract(h) * 6;
        var i = Math.floor(h), f = h - i;
        var p = v * (1 - s), q = v * (1 - s * f), t = v * (1 - s * (1 - f));
        switch (i % 6) {
            case 0: return [v, t, p];
            case 1: return [q, v, p];
            case 2: return [p, v, t];
            case 3: return [p, q, v];
            case 4: return [t, p, v];
            default: return [v, p, q];
        }
    };

    util.rgbToHsv = function (rgb) {
        var r = rgb[0], g = rgb[1], b = rgb[2];
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
        if (d > 0) {
            if (mx === r) { h = ((g - b) / d) % 6; } else if (mx === g) { h = (b - r) / d + 2; } else { h = (r - g) / d + 4; }
            h /= 6;
            if (h < 0) { h += 1; }
        }
        return [h, mx === 0 ? 0 : d / mx, mx];
    };

    util.debounce = function (fn, ms) {
        var t = null;
        return function () {
            var args = arguments, self = this;
            if (t) { clearTimeout(t); }
            t = setTimeout(function () { t = null; fn.apply(self, args); }, ms);
        };
    };

    // el('div', {class: 'x', onclick: fn}, [children or text])
    util.el = function (tag, attrs, children) {
        var node = document.createElement(tag);
        if (attrs) {
            Object.keys(attrs).forEach(function (k) {
                var v = attrs[k];
                if (v === undefined || v === null || v === false) { return; }
                if (k === 'class') { node.className = v; }
                else if (k === 'text') { node.textContent = v; }
                else if (k === 'style' && typeof v === 'object') { Object.assign(node.style, v); }
                else if (k.slice(0, 2) === 'on' && typeof v === 'function') { node.addEventListener(k.slice(2), v); }
                else if (v === true) { node.setAttribute(k, ''); }
                else { node.setAttribute(k, String(v)); }
            });
        }
        if (children !== undefined && children !== null) {
            (Array.isArray(children) ? children : [children]).forEach(function (c) {
                if (c === undefined || c === null || c === false) { return; }
                node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
            });
        }
        return node;
    };

    // ---- events
    SM.Emitter = function () { this._subs = {}; };
    SM.Emitter.prototype.on = function (name, fn) {
        (this._subs[name] = this._subs[name] || []).push(fn);
        var self = this;
        return function () { self.off(name, fn); };
    };
    SM.Emitter.prototype.off = function (name, fn) {
        var list = this._subs[name];
        if (!list) { return; }
        var i = list.indexOf(fn);
        if (i >= 0) { list.splice(i, 1); }
    };
    SM.Emitter.prototype.emit = function (name, payload) {
        var list = (this._subs[name] || []).slice();
        for (var i = 0; i < list.length; i++) {
            try { list[i](payload); } catch (e) { if (root.console) { root.console.error(e); } }
        }
    };

    // ---- words shown to the user. Every file adds its own with SM.strings.add.
    SM.strings = {
        lang: 'en',
        tables: { en: {} },
        add: function (lang, table) {
            var t = this.tables[lang] = this.tables[lang] || {};
            Object.keys(table).forEach(function (k) { t[k] = table[k]; });
        }
    };

    // SM.t('save.done', {name: 'hex_beacon'}) with "Saved {name}" in the table
    SM.t = function (key, vars) {
        var table = SM.strings.tables[SM.strings.lang] || {};
        var s = Object.prototype.hasOwnProperty.call(table, key) ? table[key] : SM.strings.tables.en[key];
        if (s === undefined) { return key; }
        if (vars) {
            s = s.replace(/\{(\w+)\}/g, function (m, k) {
                return Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m;
            });
        }
        return s;
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM; }
})(typeof window !== 'undefined' ? window : globalThis);
