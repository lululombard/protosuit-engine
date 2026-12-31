// Shader maker, the start of the page: the top bar, the keys, and the wiring
// between the panels.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui;
    var store = SM.store;

    SM.strings.add('en', {
        'top.brand': 'Shader maker',
        'top.new': 'New',
        'top.newHint': 'Start a new animation from a ready made one',
        'top.open': 'Open',
        'top.openHint': 'Open an animation that already exists',
        'top.save': 'Save',
        'top.saveHint': 'Write the animation into the engine folder',
        'top.saveHintFile': 'Download the animation as files',
        'top.export': 'Download',
        'top.exportHint': 'Download the .glsl and its config entry',
        'top.undo': 'Undo',
        'top.redo': 'Redo',
        'top.help': 'How this works',
        'top.nothing': 'nothing open',
        'top.modeServer': 'Working in ',
        'top.modeFile': 'No engine folder, files by hand',
        'top.unsaved': 'not saved yet',
        'app.dropTitle': 'Open the dropped files?',
        'app.dropBody': 'The animation you are working on has changes that are not saved. They stay in this browser as a working copy, but opening something else replaces them.',
        'app.dropOk': 'Open the files',
        'app.libraryFailed': 'The engine folder could not be read: {why}'
    });

    var top = {};

    function buildTop() {
        var bar = document.getElementById('sm-top');
        top.emoji = el('span', { class: 'sm-doc-emoji' });
        top.name = el('span', { class: 'sm-doc-name', text: SM.t('top.nothing') });
        top.dirty = el('span', { class: 'sm-doc-dirty', title: SM.t('top.unsaved'), hidden: true });
        top.undo = ui.button({ icon: 'undo', title: SM.t('top.undo'), kind: 'ghost', onclick: function () { store.undo(); } });
        top.redo = ui.button({ icon: 'redo', title: SM.t('top.redo'), kind: 'ghost', onclick: function () { store.redo(); } });
        top.save = ui.button({ icon: 'save', label: SM.t('top.save'), kind: 'primary', title: SM.t('top.saveHint'), onclick: function () { ui.library.showSave(); } });
        top.exportBtn = ui.button({ icon: 'download', label: SM.t('top.export'), title: SM.t('top.exportHint'), onclick: function () { ui.library.showExport(); } });
        top.mode = el('span', { class: 'sm-mode-chip' });
        [
            el('span', { class: 'sm-brand' }, [el('b', { text: 'Shader' }), ' maker']),
            ui.button({ icon: 'fresh', label: SM.t('top.new'), title: SM.t('top.newHint'), onclick: function () { ui.library.showNew(); } }),
            ui.button({ icon: 'open', label: SM.t('top.open'), title: SM.t('top.openHint'), onclick: function () { ui.library.showOpen(); } }),
            top.save, top.exportBtn,
            el('span', { class: 'sm-doc-chip' }, [top.emoji, top.name, top.dirty]),
            top.undo, top.redo,
            el('span', { class: 'sm-top-gap' }),
            top.mode,
            ui.button({ icon: 'info', title: SM.t('top.help'), kind: 'ghost', onclick: function () { ui.library.showHelp(); } })
        ].forEach(function (n) { bar.appendChild(n); });
    }

    function syncTop() {
        var d = store.state.doc;
        top.emoji.textContent = d ? d.animation.emoji || '' : '';
        top.emoji.hidden = !top.emoji.textContent;
        top.name.textContent = d ? d.animation.name || d.animation.key : SM.t('top.nothing');
        top.dirty.hidden = !d || !store.isDirty();
        top.undo.disabled = !store.canUndo();
        top.redo.disabled = !store.canRedo();
        top.save.disabled = !d;
        top.exportBtn.disabled = !d;
        var server = store.state.mode === 'server';
        top.exportBtn.hidden = !server;
        top.save.title = SM.t(server ? 'top.saveHint' : 'top.saveHintFile');
        ui.clear(top.mode);
        if (server) {
            var rootPath = store.state.server && store.state.server.root ? String(store.state.server.root) : '';
            var short = rootPath.split(/[\\/]/).filter(Boolean).slice(-2).join('/');
            top.mode.appendChild(document.createTextNode(SM.t('top.modeServer')));
            top.mode.appendChild(el('b', { text: short || rootPath }));
            top.mode.title = rootPath;
        } else {
            top.mode.textContent = SM.t('top.modeFile');
            top.mode.title = '';
        }
    }

    // ---- checks that run a moment after every change
    var lintLater = util.debounce(function () {
        var d = store.state.doc;
        if (!d) { store.setLints([]); return; }
        var lints;
        try {
            lints = SM.doc.lint(d.text, d.animation, { audioTopHz: store.state.engine.audioTopHz, knows: store.state.engine.knows });
        } catch (e) {
            lints = [];
            lints.crash = e;
        }
        // the page goes on without them, so at least the console says what went wrong
        [store.parsed(), lints].forEach(function (answer) {
            if (answer && answer.crash && root.console) { root.console.error(answer.crash); }
        });
        store.setLints(lints);
    }, 250);

    var keepLater = util.debounce(function () { SM.files.saveWorkingCopy(); }, 600);

    function typingInField(target) {
        if (!target || !target.tagName) { return false; }
        var tag = target.tagName.toLowerCase();
        if (tag === 'textarea' || tag === 'select' || target.isContentEditable) { return true; }
        if (tag !== 'input') { return false; }
        var type = (target.getAttribute('type') || 'text').toLowerCase();
        return ['text', 'number', 'search', 'email', 'url', 'password'].indexOf(type) >= 0;
    }

    function onKeyDown(e) {
        var mod = e.metaKey || e.ctrlKey;
        var key = e.key.toLowerCase();
        if (mod && key === 's') {
            e.preventDefault();
            if (store.state.doc) { ui.library.showSave(); }
            return;
        }
        if (typingInField(e.target)) { return; }
        if (mod && key === 'z') {
            e.preventDefault();
            if (e.shiftKey) { store.redo(); } else { store.undo(); }
            return;
        }
        if (mod && key === 'y') { e.preventDefault(); store.redo(); return; }
        if (mod || e.altKey) { return; }
        if (key === 'b' && !e.repeat) { ui.preview.boop(true); return; }
        if (key === ' ' && e.target === document.body) { e.preventDefault(); ui.preview.togglePlay(); }
    }

    function onKeyUp(e) {
        if (e.key.toLowerCase() === 'b') { ui.preview.boop(false); }
    }

    function onDrop(e) {
        if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) { return; }
        e.preventDefault();
        var list = e.dataTransfer.files;
        var hasShader = Array.prototype.some.call(list, function (f) { return /\.(glsl|frag|fs)$/i.test(f.name); });
        var go = function () {
            SM.files.openFiles(list).then(function (r) {
                (r.notes || []).forEach(function (n) { ui.toast(n, 'info'); });
            }).catch(function (err) { ui.toast(err.message, 'error'); });
        };
        if (hasShader && ui.library.hasUnsavedWork()) {
            ui.confirm({ title: SM.t('app.dropTitle'), message: SM.t('app.dropBody'), ok: SM.t('app.dropOk') })
                .then(function (yes) { if (yes) { go(); } });
        } else {
            go();
        }
    }

    function boot() {
        buildTop();
        ui.preview.mount(document.getElementById('sm-stage'));
        ui.layers.mount(document.getElementById('sm-layers'));
        ui.inspector.mount(document.getElementById('sm-inspector'));
        ui.code.mount(document.getElementById('sm-code'));

        store.on('doc', function () { syncTop(); lintLater(); keepLater(); });
        store.on('open', function () { syncTop(); lintLater(); });
        store.on('saved', syncTop);
        store.on('library', syncTop);
        store.on('compile', lintLater);
        store.on('saved', function () { SM.pictures.forget('file:'); });

        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
        window.addEventListener('blur', function () { ui.preview.boop(false); });
        document.addEventListener('dragover', function (e) {
            if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); }
        });
        document.addEventListener('drop', onDrop);

        syncTop();
        SM.files.detect().then(function () {
            return SM.files.loadLibrary();
        }).catch(function (err) {
            ui.toast(SM.t('app.libraryFailed', { why: err && err.message ? err.message : String(err) }), 'error');
        }).then(function () {
            syncTop();
            ui.library.showWelcome(SM.files.loadWorkingCopy());
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})(typeof window !== 'undefined' ? window : globalThis);
