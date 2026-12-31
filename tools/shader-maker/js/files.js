// Shader maker, everything that reads or writes outside the page: the local
// server (when the page is served by server.py), files the person picks,
// downloads, pictures, and the working copy kept in the browser.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var store = SM.store;

    SM.strings.add('en', {
        'files.noServer': 'The local server did not answer.',
        'files.http': 'The local server answered with an error ({status}).',
        'files.otherFolder': 'The shader maker was started again and works in another folder now. Reload this page to go on there, what you have open is kept.',
        'files.badConfig': 'config.yaml could not be read: {why}',
        'files.noShaderFile': 'No .glsl file in what you picked.',
        'files.madeUpSliders': 'No config entry came with this file, so its suit sliders start at made up values.',
        'files.keyTaken': 'The id "{key}" is already used by another animation.',
        'files.fileTaken': 'A file named {file} already exists in the animations folder.',
        'files.compileFirst': 'The shader has an error. Fix it first, the suit would keep showing the old animation.',
        'files.lintFirst': 'There is a problem that would freeze the suit. Fix it first: {what}',
        'files.changedOnDisk': '{file} changed on disk since you opened it.',
        'files.configChanged': 'config.yaml changed on disk since the page read it. It was read again, check the changes and save once more.',
        'files.isLink': '{file} is a link to {target}. Saving changes every animation that uses it.',
        'files.savedShaderOnly': 'The .glsl is saved, config.yaml is not yet.'
    });

    var files = SM.files = {};

    var CONFIG_BLOCKS = ['animations', 'audio_capture', 'display', 'transitions'];
    var WORKING_COPY = 'shaderMaker.workingCopy';
    var fullConfigText = null;      // file mode only, never stored, never sent anywhere
    var assets = {};                // "images:name.png" -> {url, type} for files the person gave us
    var resourceCache = {};         // "image:name.png" -> Promise of an element

    // ---- the local server
    // What every request says about this page. The folder is the one the page started
    // with: when the server was started again with another one it refuses, and nothing
    // is saved in the wrong place.
    function pageHeaders() {
        var headers = { 'X-Shader-Maker': '1' };
        var folder = store.state.server && store.state.server.root;
        if (folder) {
            try { headers['X-Shader-Maker-Folder'] = encodeURIComponent(folder); } catch (e) { /* a name no text can hold */ }
        }
        return headers;
    }

    function api(method, path, body) {
        var headers = pageHeaders();
        if (body !== undefined) { headers['Content-Type'] = 'application/json'; }
        return fetch(path, {
            method: method, headers: headers, cache: 'no-store',
            body: body === undefined ? undefined : JSON.stringify(body)
        }).catch(function () {
            throw new Error(SM.t('files.noServer'));
        }).then(function (res) {
            return res.json().catch(function () { return {}; }).then(function (data) {
                if (!res.ok) {
                    var err = new Error(data.code === 'otherFolder' ? SM.t('files.otherFolder')
                        : (data.error || SM.t('files.http', { status: res.status })));
                    err.status = res.status;
                    err.code = data.code;
                    throw err;
                }
                return data;
            });
        });
    }
    files.api = api;

    // Finds out whether the page is served by server.py.
    // What the renderer of the engine folder can do, from the words the server
    // found in it. null when nobody can tell (no server, no renderer there).
    function knowsOf(words) {
        if (!Array.isArray(words)) { return null; }
        function has(word) { return words.indexOf(word) >= 0; }
        return {
            boop: has('iBoop'), sums: has('Phase'), trails: has('prevFrame'), events: has('@events'),
            pictures: has('"image"'), inputs: has('iFace'), rainbow: has('rainbow'), suitColour: has('external_color'),
            mirror: has('mirror_mode'), soundSettings: has('max_freq_hz'), soundByName: has('uses_audio_texture')
        };
    }

    // The older sound chain, as close as the newer one gets to it.
    var OLD_SOUND = { max_freq_hz: 22050, band_edges_hz: [], noise_gate: 1e-6, max_peak_jump: 1e30, smooth_factor: 0.3 };

    files.detect = function () {
        if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) {
            store.state.mode = 'file';
            return Promise.resolve('file');
        }
        return api('GET', '/api/info').then(function (info) {
            store.state.mode = 'server';
            store.state.server = info;
            store.state.engine.knows = knowsOf(info.renderer);
            return 'server';
        }).catch(function () {
            store.state.mode = 'file';
            return 'file';
        });
    };

    function blockObject(text, key) {
        if (!text) { return undefined; }
        try {
            var v = SM.yaml.parse(text);
            return v && typeof v === 'object' ? v[key] : undefined;
        } catch (e) {
            return undefined;
        }
    }

    // Takes the text of the config blocks and fills the library and the engine settings.
    function useBlocks(blocks) {
        var anim = blocks.animations;
        var library = { order: [], byKey: {}, problems: [], blockText: '', blockHash: null };
        if (anim && anim.text) {
            var parsed;
            try {
                parsed = SM.config.parseAnimations(anim.text);
            } catch (e) {
                parsed = { order: [], byKey: {}, problems: [SM.t('files.badConfig', { why: e.message })] };
            }
            library.order = parsed.order;
            library.byKey = parsed.byKey;
            library.problems = parsed.problems || [];
            library.blockText = anim.text;
            library.blockHash = anim.hash || null;
        }
        var audioObj = blockObject(blocks.audio_capture && blocks.audio_capture.text, 'audio_capture');
        var engine = store.state.engine, knows = engine.knows;
        if (knows && !knows.soundSettings) { audioObj = Object.assign({}, audioObj, OLD_SOUND); }
        engine.audio = SM.audio.settingsFromConfig(audioObj);
        engine.audioTopHz = files.topHzOf(engine.audio);
        var display = blockObject(blocks.display && blocks.display.text, 'display');
        engine.mirrorMode = display && display.mirror_mode !== undefined ? display.mirror_mode : 'auto';
        if (knows && !knows.mirror) { engine.mirrorMode = 'off'; }
        var transitions = blockObject(blocks.transitions && blocks.transitions.text, 'transitions');
        if (transitions && typeof transitions.duration === 'number' && transitions.duration > 0) {
            engine.glideSeconds = transitions.duration;
        }
        store.setLibrary(library);
        store.emit('engine', engine);
        return library;
    }

    // The top of the spectrum's pitch axis.
    files.topHzOf = function (settings) {
        var v = settings && settings.max_freq_hz;
        return typeof v === 'number' && v > 0 ? v : 6000;
    };

    files.loadLibrary = function () {
        if (store.state.mode !== 'server') {
            if (!store.state.engine.audio) {
                store.state.engine.audio = SM.audio.settingsFromConfig(undefined);
                store.state.engine.audioTopHz = files.topHzOf(store.state.engine.audio);
            }
            return Promise.resolve(store.state.library);
        }
        return api('GET', '/api/config').then(function (data) {
            return useBlocks(data.blocks || {});
        });
    };

    // File mode: the person picked a whole config.yaml.
    files.useConfigText = function (text) {
        fullConfigText = text;
        var found = SM.config.extractBlocks(text, CONFIG_BLOCKS);
        return useBlocks(found);
    };

    files.hasFullConfig = function () { return fullConfigText !== null; };

    // ---- opening
    // What an animation of the library looks like on disk, without opening it.
    files.peek = function (key) {
        var animation = store.state.library && store.state.library.byKey[key];
        if (!animation) { return Promise.reject(new Error('unknown animation ' + key)); }
        return api('GET', '/api/shader?file=' + encodeURIComponent(animation.leftShader)).then(function (data) {
            return { text: data.text, animation: animation };
        });
    };

    files.openFromLibrary = function (key) {
        var lib = store.state.library;
        var animation = lib && lib.byKey[key];
        if (!animation) { return Promise.reject(new Error('unknown animation ' + key)); }
        var file = animation.leftShader;
        return api('GET', '/api/shader?file=' + encodeURIComponent(file)).then(function (data) {
            store.open({
                key: key, text: data.text, animation: animation,
                origin: { kind: 'server', file: file, isNew: false, hash: data.hash, link: data.link || null }
            });
        });
    };

    function readText(file) {
        return new Promise(function (resolve, reject) {
            var r = new FileReader();
            r.onload = function () { resolve(String(r.result)); };
            r.onerror = function () { reject(r.error || new Error('could not read ' + file.name)); };
            r.readAsText(file);
        });
    }

    function extOf(name) {
        var m = /\.([A-Za-z0-9]+)$/.exec(name);
        return m ? m[1].toLowerCase() : '';
    }

    var IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp'];
    var VIDEO_EXT = ['mp4', 'webm'];

    // Remember a picture or a video the person gave us, by its file name.
    files.addAsset = function (file) {
        var ext = extOf(file.name);
        var kind = IMAGE_EXT.indexOf(ext) >= 0 ? 'images' : (VIDEO_EXT.indexOf(ext) >= 0 ? 'video' : null);
        if (!kind) { return false; }
        var id = kind + ':' + file.name;
        if (assets[id]) { URL.revokeObjectURL(assets[id].url); }
        assets[id] = { url: URL.createObjectURL(file), name: file.name };
        delete resourceCache[(kind === 'images' ? 'image:' : 'video:') + file.name];
        store.emit('assets', {});
        return true;
    };

    function keyFromFileName(name) {
        var base = name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!/^[a-z]/.test(base)) { base = 'anim_' + base; }
        return base || 'my_animation';
    }

    // Open what the person picked or dropped: a .glsl, and maybe a config.yaml,
    // a small .yaml with just the entry, pictures.
    // Returns {opened: bool, notes: [strings]}.
    // With a server, a config.yaml that comes along only lends its values: the
    // list is the engine's own again afterwards, or a save would compare with
    // the wrong file.
    files.openFiles = function (fileList) {
        var before = store.state.library;
        return openPicked(fileList).then(function (result) {
            if (store.state.mode !== 'server' || store.state.library === before) { return result; }
            return files.loadLibrary().then(null, function () { store.setLibrary(before); })
                .then(function () { return result; });
        });
    };

    function openPicked(fileList) {
        var list = Array.prototype.slice.call(fileList || []);
        var shader = null, yamls = [], notes = [];
        list.forEach(function (f) {
            var ext = extOf(f.name);
            if (ext === 'glsl' || ext === 'frag' || ext === 'fs') { if (!shader) { shader = f; } }
            else if (ext === 'yaml' || ext === 'yml') { yamls.push(f); }
            else { files.addAsset(f); }
        });
        return Promise.all(yamls.map(readText)).then(function (texts) {
            var snippet = null;
            texts.forEach(function (text) {
                if (/^animations:/m.test(text)) {
                    files.useConfigText(text);
                } else {
                    // just one entry, as the tool exports it
                    try {
                        var parsed = SM.config.parseAnimations('animations:\n' + text.replace(/\s+$/, '') + '\n');
                        if (parsed.order.length) { snippet = parsed.byKey[parsed.order[0]]; }
                    } catch (e) {
                        notes.push(SM.t('files.badConfig', { why: e.message }));
                    }
                }
            });
            if (!shader) {
                if (!yamls.length && !list.length) { notes.push(SM.t('files.noShaderFile')); }
                return { opened: false, notes: notes };
            }
            return readText(shader).then(function (text) {
                var animation = null;
                var lib = store.state.library;
                if (snippet && (snippet.leftShader === shader.name || !lib)) { animation = snippet; }
                if (!animation && lib) {
                    lib.order.some(function (k) {
                        if (lib.byKey[k].leftShader === shader.name) { animation = lib.byKey[k]; return true; }
                        return false;
                    });
                }
                if (!animation && snippet) { animation = snippet; }
                var madeUp = false;
                if (!animation) {
                    animation = SM.config.newAnimation(keyFromFileName(shader.name));
                    animation.leftShader = shader.name;
                    animation.rightShader = shader.name;
                    var doc = SM.doc.parse(text);
                    if (doc.title) { animation.name = doc.title; }
                    madeUp = true;
                }
                var out = { text: text, animation: animation };
                if (madeUp) {
                    // give every declared uniform a slider, or the picture is black
                    var guard = 0;
                    var fixes;
                    do {
                        fixes = SM.doc.lint(out.text, out.animation, { audioTopHz: store.state.engine.audioTopHz, knows: store.state.engine.knows })
                            .filter(function (l) { return (l.code === 'noSlider' || l.code === 'noTexture') && l.fix; });
                        if (fixes.length) { out = fixes[0].fix.apply(out.text, out.animation); }
                        guard++;
                    } while (fixes.length && guard < 200);
                    if (out.animation.uniforms.length) { notes.push(SM.t('files.madeUpSliders')); }
                }
                store.open({
                    key: out.animation.key, text: out.text, animation: out.animation,
                    origin: { kind: 'files', file: shader.name, isNew: false, hash: null, link: null }
                });
                return { opened: true, notes: notes };
            });
        });
    }

    // ---- saving into the checkout (server mode)
    // Works out what a save would write, without writing. Returns
    // {file, isNew, block: {text, isNew, diff}, problems: [strings], link}
    files.planSave = function () {
        var d = store.state.doc;
        var lib = store.state.library || { byKey: {}, blockText: 'animations:\n' };
        var problems = [];
        var animation = util.deepClone(d.animation);
        var keyProblem = SM.config.validateKey(animation.key);
        if (keyProblem) { problems.push(keyProblem); }
        var file = d.origin.isNew ? animation.key + '.glsl' : d.origin.file;
        if (d.origin.isNew) {
            animation.leftShader = file;
            animation.rightShader = file;
            if (lib.byKey[animation.key]) { problems.push(SM.t('files.keyTaken', { key: animation.key })); }
        } else if (animation.key !== d.key && lib.byKey[animation.key]) {
            problems.push(SM.t('files.keyTaken', { key: animation.key }));
        }
        if (!store.state.compile.ok) { problems.push(SM.t('files.compileFirst')); }
        store.state.lints.forEach(function (l) {
            if (l.level === 'error') { problems.push(SM.t('files.lintFirst', { what: l.message })); }
        });
        var block = null;
        try {
            block = SM.config.updateBlock(lib.blockText || 'animations:\n', animation);
        } catch (e) {
            problems.push(SM.t('files.badConfig', { why: e.message }));
        }
        return { file: file, isNew: !!d.origin.isNew, animation: animation, block: block, problems: problems, link: d.origin.link };
    };

    // Writes what planSave worked out. opts = {allowLink, overwrite}
    files.commitSave = function (plan, opts) {
        opts = opts || {};
        var d = store.state.doc;
        var lib = store.state.library;
        var check = Promise.resolve();
        if (plan.isNew && !opts.overwrite) {
            check = api('GET', '/api/list?kind=shaders').then(function (data) {
                if ((data.files || []).indexOf(plan.file) >= 0) {
                    var err = new Error(SM.t('files.fileTaken', { file: plan.file }));
                    err.code = 'exists';
                    throw err;
                }
            });
        }
        if (opts.overwrite) {
            // the person saw the warning: what is on disk now is what gets replaced
            check = api('GET', '/api/shader?file=' + encodeURIComponent(plan.file)).then(function (data) {
                return data.hash;
            }, function (err) {
                if (err.status === 404) { return null; }
                throw err;
            });
        } else {
            check = check.then(function () { return plan.isNew ? null : d.origin.hash; });
        }
        return check.then(function (baseHash) {
            return api('PUT', '/api/shader', {
                file: plan.file, text: d.text, baseHash: baseHash, allowLink: !!opts.allowLink
            });
        }).then(function (shaderResult) {
            var writeConfig = plan.block && plan.block.text !== lib.blockText
                ? api('PUT', '/api/config', { animationsText: plan.block.text, baseHash: lib.blockHash, allowLink: !!opts.allowConfigLink })
                : Promise.resolve(null);
            return writeConfig.then(function () {
                return shaderResult;
            }, function (err) {
                // the .glsl is on disk now, so a second try starts from there
                d.origin = { kind: 'server', file: plan.file, isNew: false, hash: shaderResult.hash, link: plan.link || null };
                var wrapped = new Error(err.message);
                wrapped.code = err.status === 409 ? 'configChanged' : err.code;
                wrapped.shaderSaved = true;
                throw wrapped;
            });
        }).then(function (shaderResult) {
            if (!util.deepEqual(plan.animation, d.animation)) {
                d.animation = util.deepClone(plan.animation);
            }
            store.markSaved({ kind: 'server', file: plan.file, isNew: false, hash: shaderResult.hash, link: plan.link || null });
            files.clearWorkingCopy();
            return files.loadLibrary().then(function () { return shaderResult; });
        });
    };

    // A free id: my_ring, then my_ring_2, my_ring_3...
    files.freeKey = function (wanted) {
        var lib = store.state.library;
        var key = wanted, n = 2;
        while (lib && lib.byKey[key]) { key = wanted + '_' + n; n++; }
        return key;
    };

    // Turns what is open into a new animation of its own: new id, new file.
    files.startCopy = function () {
        var d = store.state.doc;
        if (!d) { return; }
        var animation = util.deepClone(d.animation);
        animation.key = files.freeKey(animation.key.replace(/_\d+$/, '') + '_2');
        animation.name = (animation.name || animation.key) + ' (copy)';
        animation.leftShader = animation.key + '.glsl';
        animation.rightShader = animation.key + '.glsl';
        store.open({
            key: animation.key, text: d.text, animation: animation, saved: false,
            origin: { kind: 'copy', file: animation.key + '.glsl', isNew: true, hash: null, link: null }
        });
    };

    // ---- export as downloads (works everywhere)
    files.download = function (name, text, type) {
        var blob = new Blob([text], { type: type || 'text/plain' });
        var url = URL.createObjectURL(blob);
        var a = util.el('a', { href: url, download: name, style: { display: 'none' } });
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }, 1000);
    };

    files.exportNames = function () {
        var d = store.state.doc;
        var file = d.origin.isNew ? d.animation.key + '.glsl' : d.origin.file;
        return { shader: file, entry: d.animation.key + '.yaml' };
    };

    files.entryText = function () {
        var d = store.state.doc;
        var animation = util.deepClone(d.animation);
        if (d.origin.isNew) {
            animation.leftShader = animation.key + '.glsl';
            animation.rightShader = animation.key + '.glsl';
        }
        return SM.config.renderEntry(animation);
    };

    // The person's own config.yaml with this animation put in. File mode only.
    files.updatedConfigText = function () {
        if (fullConfigText === null) { return null; }
        var lib = store.state.library;
        var plan = files.planSave();
        if (!plan.block || !lib || !lib.blockText) { return null; }
        var at = fullConfigText.indexOf(lib.blockText);
        if (at < 0) { return null; }
        return fullConfigText.slice(0, at) + plan.block.text + fullConfigText.slice(at + lib.blockText.length);
    };

    // ---- pictures and videos for the pretend suit
    function loadImage(url) {
        return new Promise(function (resolve) {
            var img = new Image();
            img.onload = function () { resolve(img); };
            img.onerror = function () { resolve(null); };
            img.src = url;
        });
    }

    function loadVideo(url) {
        return new Promise(function (resolve) {
            var v = document.createElement('video');
            v.muted = true;
            v.loop = true;
            v.playsInline = true;
            v.preload = 'auto';
            var done = false;
            function finish(ok) { if (!done) { done = true; resolve(ok ? v : null); } }
            v.addEventListener('loadeddata', function () {
                var p = v.play();
                if (p && p.catch) { p.catch(function () { /* stays on its first frame */ }); }
                finish(true);
            });
            v.addEventListener('error', function () { finish(false); });
            setTimeout(function () { finish(false); }, 15000);
            v.src = url;
        });
    }

    function assetUrl(kind, file) {
        var mine = assets[kind + ':' + file];
        if (mine) { return Promise.resolve(mine.url); }
        if (store.state.mode !== 'server') { return Promise.resolve(null); }
        return fetch('/api/asset?kind=' + kind + '&file=' + encodeURIComponent(file), {
            headers: pageHeaders(), cache: 'no-store'
        }).then(function (res) {
            if (!res.ok) { return null; }
            return res.blob().then(function (blob) { return URL.createObjectURL(blob); });
        }).catch(function () { return null; });
    }

    // What the pretend suit calls for each resource of the config entry.
    // Gives an element, or null when the file can't be had.
    files.loadResource = function (resource) {
        if (!resource || !resource.file || (resource.type !== 'image' && resource.type !== 'video')) {
            return Promise.resolve(null);
        }
        var id = resource.type + ':' + resource.file;
        if (!resourceCache[id]) {
            var kind = resource.type === 'image' ? 'images' : 'video';
            resourceCache[id] = assetUrl(kind, resource.file).then(function (url) {
                if (!url) { delete resourceCache[id]; return null; }
                return resource.type === 'image' ? loadImage(url) : loadVideo(url);
            });
        }
        return resourceCache[id];
    };

    // Names of the pictures (or videos, or shaders) we can offer in a picker.
    files.list = function (kind) {
        var mine = Object.keys(assets).filter(function (id) { return id.indexOf(kind + ':') === 0; })
            .map(function (id) { return assets[id].name; });
        if (store.state.mode !== 'server') { return Promise.resolve(mine.sort()); }
        return api('GET', '/api/list?kind=' + kind).then(function (data) {
            var all = (data.files || []).slice();
            mine.forEach(function (n) { if (all.indexOf(n) < 0) { all.push(n); } });
            return all.sort();
        }).catch(function () { return mine.sort(); });
    };

    // ---- the working copy: what is being edited survives a reload of the page
    files.saveWorkingCopy = function () {
        var d = store.state.doc;
        try {
            if (!d || !store.isDirty()) { localStorage.removeItem(WORKING_COPY); return; }
            localStorage.setItem(WORKING_COPY, JSON.stringify({
                key: d.key, text: d.text, animation: d.animation, origin: d.origin, saved: d.saved, at: Date.now()
            }));
        } catch (e) { /* storage full or switched off, not worth a message */ }
    };

    files.loadWorkingCopy = function () {
        try {
            var raw = localStorage.getItem(WORKING_COPY);
            if (!raw) { return null; }
            var copy = JSON.parse(raw);
            if (!copy || typeof copy.text !== 'string' || !copy.animation) { return null; }
            return copy;
        } catch (e) {
            return null;
        }
    };

    files.clearWorkingCopy = function () {
        try { localStorage.removeItem(WORKING_COPY); } catch (e) { /* nothing to do */ }
    };
})(typeof window !== 'undefined' ? window : globalThis);
