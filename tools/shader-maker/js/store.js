// Shader maker, the one place that holds what is being edited.
// The .glsl text and the animation's config entry are the whole truth.
// Everything else (layers, sliders, the picture) is worked out from them.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;

    SM.strings.add('en', {
        'store.undoNothing': 'Nothing to undo',
        'store.redoNothing': 'Nothing to redo',
        'store.failed': 'That did not work: {why}'
    });

    var store = SM.store = new SM.Emitter();

    store.state = {
        mode: 'file',              // 'file' (opened by double click) or 'server' (served by server.py)
        server: null,              // {root, layout} in server mode
        engine: { audio: null, audioTopHz: 6000, mirrorMode: 'auto', glideSeconds: 0.75, knows: null },
        library: null,             // {order, byKey, problems, blockText, blockHash} read from config.yaml
        doc: null,                 // {key, text, animation, saved, origin}
        selection: null,           // name of the selected layer
        compile: { ok: true, errors: [], active: [] },
        lints: []
    };

    var UNDO_LIMIT = 300;
    var COALESCE_MS = 1500;
    var undoStack = [];
    var redoStack = [];
    var lastCoalesce = null;
    var lastChangeAt = 0;
    var parsedCache = { text: null, doc: null };

    function snapshot() {
        var d = store.state.doc;
        return { text: d.text, animation: util.deepClone(d.animation), selection: store.state.selection };
    }

    function fixSelection() {
        var doc = store.parsed();
        if (!doc || !doc.layers.length) { store.state.selection = null; return; }
        var sel = store.state.selection;
        for (var i = 0; i < doc.layers.length; i++) {
            if (doc.layers[i].name === sel) { return; }
        }
        store.state.selection = doc.layers[doc.layers.length - 1].name;
    }

    // The parsed form of the current text. Cached, so asking often is free.
    store.parsed = function () {
        var d = store.state.doc;
        if (!d) { return null; }
        if (parsedCache.text !== d.text) {
            parsedCache = { text: d.text, doc: SM.doc.parse(d.text) };
        }
        return parsedCache.doc;
    };

    store.layer = function (name) {
        var doc = store.parsed();
        if (!doc) { return null; }
        for (var i = 0; i < doc.layers.length; i++) {
            if (doc.layers[i].name === name) { return doc.layers[i]; }
        }
        return null;
    };

    store.selectedLayer = function () { return store.layer(store.state.selection); };

    store.uniform = function (name) {
        var d = store.state.doc;
        if (!d) { return null; }
        for (var i = 0; i < d.animation.uniforms.length; i++) {
            if (d.animation.uniforms[i].name === name) { return d.animation.uniforms[i]; }
        }
        return null;
    };

    // Start working on an animation.
    // init = {key, text, animation, origin: {kind, file, isNew, hash, link}, saved}
    // saved: leave out when the text is what is on disk, false when it was
    // never saved, or {text, animation} when a working copy is picked up again.
    store.open = function (init) {
        undoStack = [];
        redoStack = [];
        lastCoalesce = null;
        var saved;
        if (init.saved === undefined || init.saved === true) {
            saved = { text: init.text, animation: util.deepClone(init.animation) };
        } else if (init.saved) {
            saved = { text: init.saved.text, animation: util.deepClone(init.saved.animation) };
        } else {
            saved = null;
        }
        store.state.doc = {
            key: init.key,
            text: init.text,
            animation: util.deepClone(init.animation),
            origin: init.origin || { kind: 'starter', file: init.key + '.glsl', isNew: true, hash: null, link: null },
            saved: saved
        };
        store.state.selection = null;
        store.state.compile = { ok: true, errors: [], active: [] };
        store.state.lints = [];
        fixSelection();
        store.emit('open', {});
        store.emit('doc', { text: true, animation: true, opened: true });
        store.emit('selection', store.state.selection);
    };

    store.close = function () {
        store.state.doc = null;
        store.state.selection = null;
        undoStack = [];
        redoStack = [];
        store.emit('open', {});
    };

    // Change the text, the config entry, or both. One call is one undo step,
    // unless it carries the same `coalesce` word as the call before it (a
    // slider being dragged).
    // patch = {text, animation, selection}, opts = {label, coalesce, source}
    store.change = function (patch, opts) {
        var d = store.state.doc;
        if (!d || !patch) { return false; }
        opts = opts || {};
        var textChanged = patch.text !== undefined && patch.text !== d.text;
        var animChanged = patch.animation !== undefined && !util.deepEqual(patch.animation, d.animation);
        var selChanged = patch.selection !== undefined && patch.selection !== store.state.selection;
        if (!textChanged && !animChanged) {
            if (selChanged) { store.select(patch.selection); }
            return false;
        }
        var now = Date.now();
        var joins = opts.coalesce && opts.coalesce === lastCoalesce && (now - lastChangeAt) < COALESCE_MS;
        if (!joins) {
            undoStack.push(snapshot());
            if (undoStack.length > UNDO_LIMIT) { undoStack.shift(); }
        }
        redoStack = [];
        lastCoalesce = opts.coalesce || null;
        lastChangeAt = now;
        if (textChanged) { d.text = patch.text; }
        if (animChanged) { d.animation = util.deepClone(patch.animation); }
        var before = store.state.selection;
        if (patch.selection !== undefined) { store.state.selection = patch.selection; }
        fixSelection();
        store.emit('doc', { text: textChanged, animation: animChanged, label: opts.label, source: opts.source });
        if (store.state.selection !== before) { store.emit('selection', store.state.selection); }
        return true;
    };

    function restore(snap) {
        var d = store.state.doc;
        var textChanged = d.text !== snap.text;
        var animChanged = !util.deepEqual(d.animation, snap.animation);
        d.text = snap.text;
        d.animation = util.deepClone(snap.animation);
        var before = store.state.selection;
        store.state.selection = snap.selection;
        fixSelection();
        lastCoalesce = null;
        store.emit('doc', { text: textChanged, animation: animChanged, undo: true });
        if (store.state.selection !== before) { store.emit('selection', store.state.selection); }
    }

    store.canUndo = function () { return !!store.state.doc && undoStack.length > 0; };
    store.canRedo = function () { return !!store.state.doc && redoStack.length > 0; };

    store.undo = function () {
        if (!store.canUndo()) { return false; }
        redoStack.push(snapshot());
        restore(undoStack.pop());
        return true;
    };

    store.redo = function () {
        if (!store.canRedo()) { return false; }
        undoStack.push(snapshot());
        restore(redoStack.pop());
        return true;
    };

    // The next change starts a new undo step even with the same coalesce word.
    store.breakUndo = function () { lastCoalesce = null; };

    store.select = function (name) {
        if (store.state.selection === name) { return; }
        store.state.selection = name;
        store.emit('selection', name);
    };

    store.isDirty = function () {
        var d = store.state.doc;
        if (!d) { return false; }
        if (!d.saved) { return true; }
        return d.text !== d.saved.text || !util.deepEqual(d.animation, d.saved.animation);
    };

    store.markSaved = function (origin) {
        var d = store.state.doc;
        if (!d) { return; }
        d.saved = { text: d.text, animation: util.deepClone(d.animation) };
        if (origin) { d.origin = origin; }
        d.key = d.animation.key;
        store.emit('saved', {});
    };

    store.setCompile = function (result) {
        store.state.compile = result;
        store.emit('compile', result);
    };

    store.setLints = function (lints) {
        store.state.lints = lints;
        store.emit('lints', lints);
    };

    store.setLibrary = function (library) {
        store.state.library = library;
        store.emit('library', library);
    };

    // ---- actions: what the panels call. Each one is one edit of the text,
    // the config entry, or both, and goes through store.change.
    var actions = SM.actions = {};

    function topHz() { return store.state.engine.audioTopHz; }

    function fail(e) {
        if (root.console) { root.console.error(e); }
        if (SM.ui && SM.ui.toast) { SM.ui.toast(SM.t('store.failed', { why: e && e.message ? e.message : String(e) }), 'error'); }
    }

    // fn(text, animation) returns a patch {text, animation, selection} or null
    function edit(fn, opts) {
        var d = store.state.doc;
        if (!d) { return null; }
        var out;
        try {
            out = fn(d.text, d.animation);
        } catch (e) {
            fail(e);
            return null;
        }
        if (!out) { return null; }
        store.change(out, opts);
        return out;
    }
    actions.edit = edit;

    function findUniform(animation, name) {
        for (var i = 0; i < animation.uniforms.length; i++) {
            if (animation.uniforms[i].name === name) { return animation.uniforms[i]; }
        }
        return null;
    }

    // -- layers
    actions.setKnob = function (layer, knob, value) {
        return edit(function (text) {
            return { text: SM.doc.setKnob(text, layer, knob, value) };
        }, { coalesce: 'knob:' + layer + ':' + knob, label: 'knob' });
    };

    // Several numbers of one layer in one step, for a handle that is dragged on
    // the fin. A number that is a suit slider changes in the config entry, for
    // the left fin when it has one value per fin, since that is where it is dragged.
    actions.setKnobs = function (layer, values) {
        return edit(function (text, animation) {
            var l = SM.doc.parse(text).layers.filter(function (x) { return x.name === layer; })[0];
            if (!l) { return null; }
            var next;
            Object.keys(values).forEach(function (knob) {
                var slider = l.spec ? l.spec.binds[knob] : undefined;
                if (!slider) { text = SM.doc.setKnob(text, layer, knob, values[knob]); return; }
                next = next || util.deepClone(animation);
                var u = findUniform(next, slider);
                if (u) { (u.perFin ? u.left : u).value = values[knob]; }
            });
            return { text: text, animation: next };
        }, { coalesce: 'knobs:' + layer, label: 'knob' });
    };

    actions.setBackground = function (rgb) {
        return edit(function (text) {
            return { text: SM.doc.setBackground(text, rgb) };
        }, { coalesce: 'background', label: 'background' });
    };

    actions.addLayer = function (kind, after) {
        return edit(function (text, animation) {
            var r = SM.doc.addLayer(text, animation, kind, { after: after, audioTopHz: topHz() });
            return { text: r.text, animation: r.animation, selection: r.name };
        }, { label: 'add layer' });
    };

    actions.removeLayer = function (name) {
        return edit(function (text, animation) {
            return SM.doc.removeLayer(text, animation, name);
        }, { label: 'remove layer' });
    };

    actions.moveLayer = function (name, toIndex) {
        return edit(function (text) {
            return { text: SM.doc.moveLayer(text, name, toIndex), selection: name };
        }, { label: 'move layer' });
    };

    actions.duplicateLayer = function (name) {
        return edit(function (text, animation) {
            var r = SM.doc.duplicateLayer(text, animation, name);
            return { text: r.text, animation: r.animation, selection: r.name };
        }, { label: 'duplicate layer' });
    };

    actions.renameLayer = function (name, newName, note) {
        return edit(function (text) {
            var t = SM.doc.renameLayer(text, name, newName, note);
            var doc = SM.doc.parse(t);
            var sel = null;
            for (var i = 0; i < doc.layers.length; i++) {
                if (doc.layers[i].name.toLowerCase() === String(newName).trim().toLowerCase()) { sel = doc.layers[i].name; }
            }
            return { text: t, selection: sel || undefined };
        }, { label: 'rename layer' });
    };

    actions.setSpec = function (name, spec) {
        return edit(function (text, animation) {
            return SM.doc.setSpec(text, animation, name, spec);
        }, { label: 'layer options' });
    };

    actions.setOff = function (name, off) {
        return edit(function (text) {
            return { text: SM.doc.setOff(text, name, off) };
        }, { label: off ? 'switch off' : 'switch on' });
    };

    actions.resetLayer = function (name) {
        return edit(function (text, animation) {
            return SM.doc.resetLayer(text, animation, name);
        }, { label: 'reset layer' });
    };

    // from the code editor: the whole chunk of one layer was retyped
    actions.replaceLayer = function (name, chunkText, source) {
        return edit(function (text, animation) {
            var before = SM.doc.parse(text);
            var index = -1;
            before.layers.forEach(function (l, i) { if (l.name === name) { index = i; } });
            var out = SM.doc.replaceLayer(text, animation, name, chunkText);
            // typing in the name line renames the layer: keep it selected
            var after = SM.doc.parse(out.text);
            if (index >= 0 && after.layers.length === before.layers.length && after.layers[index]) {
                out.selection = after.layers[index].name;
            }
            return out;
        }, { coalesce: 'type:layer', label: 'typing', source: source });
    };

    // from the code editor: the whole file was retyped
    actions.setText = function (text, source) {
        return edit(function (before) {
            // typing in a name line renames the layer: keep it selected
            var was = SM.doc.parse(before).layers, is = SM.doc.parse(text).layers, sel;
            if (was.length === is.length) {
                was.forEach(function (l, i) { if (l.name === store.state.selection) { sel = is[i].name; } });
            }
            return { text: text, selection: sel };
        }, { coalesce: 'type:file', label: 'typing', source: source });
    };

    actions.settle = function () {
        return edit(function (text, animation) {
            return SM.doc.settle(text, animation, { audioTopHz: topHz() });
        }, { label: 'tidy' });
    };

    actions.bindKnob = function (layer, knob, opts) {
        return edit(function (text, animation) {
            return SM.doc.bindKnob(text, animation, layer, knob, opts || {});
        }, { label: 'make a suit slider' });
    };

    actions.unbindKnob = function (layer, knob) {
        return edit(function (text, animation) {
            return SM.doc.unbindKnob(text, animation, layer, knob);
        }, { label: 'back to a layer number' });
    };

    actions.applyFix = function (fix) {
        return edit(function (text, animation) {
            return fix.apply(text, animation);
        }, { label: 'fix' });
    };

    // -- suit sliders (the config entry)
    function editAnimation(fn, opts) {
        return edit(function (text, animation) {
            var next = util.deepClone(animation);
            var r = fn(next, text);
            if (r === false) { return null; }
            return { animation: next, text: typeof r === 'string' ? r : undefined };
        }, opts);
    }
    actions.editAnimation = editAnimation;

    // value for one fin, or for both. fin: 'left', 'right' or 'both'
    actions.setUniformValue = function (name, value, fin) {
        return editAnimation(function (a) {
            var u = findUniform(a, name);
            if (!u) { return false; }
            if (u.perFin) {
                if (fin !== 'right') { u.left.value = value; }
                if (fin !== 'left') { u.right.value = value; }
            } else {
                u.value = value;
            }
        }, { coalesce: 'uniform:' + name + ':' + (fin || 'both'), label: 'suit slider' });
    };

    // patch = {min, max, step, rainbow, externalColor, externalColorAnalogous}
    actions.setUniformMeta = function (name, patch) {
        return editAnimation(function (a) {
            var u = findUniform(a, name);
            if (!u) { return false; }
            var targets = u.perFin ? [u.left, u.right] : [u];
            targets.forEach(function (t) {
                Object.keys(patch).forEach(function (k) {
                    if (patch[k] === undefined || patch[k] === false || patch[k] === null) { delete t[k]; } else { t[k] = patch[k]; }
                });
            });
        }, { coalesce: 'meta:' + name, label: 'suit slider' });
    };

    // one value for both fins, or one each
    actions.setUniformPerFin = function (name, perFin) {
        return editAnimation(function (a) {
            var u = findUniform(a, name);
            if (!u || u.perFin === perFin) { return false; }
            var keys = ['type', 'value', 'min', 'max', 'step', 'rainbow', 'externalColor', 'externalColorAnalogous'];
            if (perFin) {
                var side = {};
                keys.forEach(function (k) { if (u[k] !== undefined) { side[k] = u[k]; delete u[k]; } });
                u.perFin = true;
                u.left = side;
                u.right = util.deepClone(side);
            } else {
                var from = u.left;
                delete u.left;
                delete u.right;
                u.perFin = false;
                keys.forEach(function (k) { if (from[k] !== undefined) { u[k] = from[k]; } });
            }
        }, { label: 'suit slider' });
    };

    actions.removeUniform = function (name) {
        return edit(function (text, animation) {
            var next = util.deepClone(animation);
            next.uniforms = next.uniforms.filter(function (u) { return u.name !== name; });
            return { animation: next };
        }, { label: 'remove suit slider' });
    };

    actions.setAnimationField = function (field, value) {
        return editAnimation(function (a, text) {
            if (a[field] === value) { return false; }
            var was = a[field];
            a[field] = value;
            if (field === 'name') { return SM.doc.retitle(text, was, value); }
            if (field === 'key' && store.state.doc.origin.isNew) {
                a.leftShader = value + '.glsl';
                a.rightShader = value + '.glsl';
            }
        }, { coalesce: 'field:' + field, label: 'animation' });
    };

    actions.setResourceFile = function (name, file) {
        return editAnimation(function (a) {
            var hit = false;
            a.resources.forEach(function (r) {
                if (r.name === name && r.file !== file) { r.file = file; hit = true; }
            });
            return hit ? undefined : false;
        }, { label: 'picture' });
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.store; }
})(typeof window !== 'undefined' ? window : globalThis);
