// Shader maker, the stage: the pretend suit with its two fins, the buttons
// that fake what the real suit sends (time, boop, sound, tempo, suit colour),
// and the handles to drag the selected layer.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui;
    var store = SM.store;
    var actions = SM.actions;

    SM.strings.add('en', {
        'stage.play': 'Play',
        'stage.pause': 'Pause',
        'stage.restart': 'Start the animation again from zero',
        'stage.boop': 'Boop',
        'stage.boopHint': 'Hold it like a hand on the snout. Key: B',
        'stage.sound': 'Sound',
        'stage.soundOff': 'Silence',
        'stage.soundMusic': 'Test music',
        'stage.soundMic': 'Microphone',
        'stage.soundFile': 'A sound file...',
        'stage.tempo': 'Tempo',
        'stage.hear': 'Hear the sound',
        'stage.mute': 'Mute the sound',
        'stage.suitColour': 'Suit colour',
        'stage.suitColourHint': 'What the colour sensor on the suit sees. Sliders marked "follows the suit colour" take its hue.',
        'stage.more': 'More suit inputs',
        'stage.moreTitle': 'More suit inputs',
        'stage.face': 'Face on the visor',
        'stage.fps': 'Frames per second',
        'stage.fpsFull': 'As fast as this screen',
        'stage.fpsHint': 'Trails and anything counted in frames change with the frame rate. The Pi often runs slower than this computer.',
        'stage.sensors': 'Head and Pi sensors',
        'stage.sensorsUnknown': 'Not known yet, just started',
        'stage.sensorsTypical': 'Typical values',
        'stage.sendBeat': 'Send the beat to the shader, as a show does',
        'stage.sendBeatHint': 'Off: the shader runs on its own bpm slider, like with only a microphone.',
        'stage.startBeat': 'Jump to beat',
        'stage.startBeatHint': 'Shows run for hundreds of beats. Some bugs only show far into a song.',
        'stage.fpsLabel': 'fps',
        'stage.mirrorOn': 'One picture for both fins',
        'stage.mirrorOff': 'Each fin drawn on its own (twice the work on the suit)',
        'stage.low': 'Low',
        'stage.mid': 'Mid',
        'stage.high': 'High',
        'stage.beat': 'Beat',
        'stage.noWebgl': 'This browser has no WebGL2, so the fins can not be drawn. Try a recent Firefox, Chrome or Safari.',
        'stage.error': 'The shader has an error on line {line}. The fins show the last version that worked.',
        'stage.errorNoLine': 'The shader has an error. The fins show the last version that worked.',
        'stage.errorDark': 'The shader has an error on line {line}, so the fins stay dark.',
        'stage.errorDarkNoLine': 'The shader has an error, so the fins stay dark.',
        'stage.showError': 'Show me',
        'stage.missing': 'Pictures not found, a grey stand-in is shown: {files}',
        'stage.notPicked': 'No picture is picked yet, so you see a grey stand-in. Pick one in the settings of the layer.',
        'stage.giveFiles': 'Give the files',
        'stage.lost': 'The graphics card dropped the picture. It comes back by itself in a moment.'
    });

    var preview = ui.preview = {};

    var suit = null;
    var st = null;
    var source = null;
    var spectrum = null;
    var canvas, overlay, finHit, handleLayer, banner, bannerText, note, noteText, giveBtn;
    var playBtn, boopBtn, statusEls = {};
    var current = { source: null, animSig: null, pv: null };
    var compileTimer = null;
    var inputs = { sound: 'off', bpm: 120, hear: false, sendBeat: false, colourOn: false, colour: [1, 0.3, 0], fps: 0, sensors: 'unknown', face: 0 };
    var clockWasSet = false;
    var switching = false;          // a sound is being opened, its errors are told there
    var lastStatusAt = 0;
    var handleSig = null;
    var handleNodes = [];
    var drag = null;

    var SVG = 'http://www.w3.org/2000/svg';
    function svgEl(tag, attrs) {
        var n = document.createElementNS(SVG, tag);
        Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
        return n;
    }

    var DARK = '#version 300 es\nprecision highp float;\nout vec4 fragColor;\nvoid main() { fragColor = vec4(0.0, 0.0, 0.0, 1.0); }\n';

    // ---- what makes a recompile necessary on the config side
    function strip(o) { return [o.type, o.min, o.max, !!o.rainbow, !!o.externalColor, !!o.externalColorAnalogous]; }
    function animSig(a) {
        return JSON.stringify({
            s: a.renderScale, r: a.resources,
            u: a.uniforms.map(function (u) { return u.perFin ? [u.name, 1, strip(u.left), strip(u.right)] : [u.name, 0, strip(u)]; })
        });
    }

    function pushKnobs() {
        if (!current.pv) { return; }
        current.pv.knobs.forEach(function (k) { st.setExtra(k.uniform, k.value); });
    }

    function pushValues() {
        var d = store.state.doc;
        if (!d || !st) { return; }
        pushKnobs();
        d.animation.uniforms.forEach(function (u) {
            if (u.perFin) {
                st.setValue(u.name, u.left.value, 'left');
                st.setValue(u.name, u.right.value, 'right');
            } else {
                st.setValue(u.name, u.value, 'both');
            }
        });
    }

    // The older renderer gives the sound to every shader that reads iChannel0.
    // The newer one wants an entry in config.yaml. When nobody can tell which
    // one it will be, the sound plays here and the checks say it needs the entry.
    preview.withSound = function (a) {
        var knows = store.state.engine.knows;
        if (knows && !knows.soundByName) { return a; }
        if (a.resources.some(function (r) { return r.name === 'iChannel0'; })) { return a; }
        return Object.assign({}, a, { resources: [{ name: 'iChannel0', type: 'audio' }].concat(a.resources) });
    };

    function compile(keep) {
        compileTimer = null;
        var d = store.state.doc;
        if (!d || !suit) { return; }
        var pv = SM.doc.preview(d.text);
        var animation = preview.withSound(d.animation);
        var result;
        if (pv.crash && root.console) { root.console.error(pv.crash); }
        current.pv = pv;
        current.source = pv.source;
        pushKnobs();            // the check of the types looks at them
        try {
            // What runs here is a twin of the file, with a uniform for every number of a
            // layer. In the file they are constants, so code that changes one works in the
            // twin and fails on the suit. That's why the file itself has to compile too.
            var real = pv.file === pv.source ? { ok: true } : suit.check(pv.file);
            result = real.ok ? suit.setProgram({ source: pv.source, animation: animation, keep: keep }) : real;
            if (real.ok && !result.ok && pv.file !== pv.source) {
                // the other way round: show the file, its sliders compile again when they move
                result = suit.setProgram({ source: pv.file, animation: animation, keep: keep });
                current.source = null;
            }
        } catch (e) {
            result = { ok: false, errors: [{ line: 0, message: e.message }], active: [] };
        }
        current.animSig = animSig(d.animation);
        if (result.ok) {
            current.dark = false;
            st.clearExtras();   // the numbers of layers that are gone
        } else if (!keep) {
            // it never worked, and what was open before has no place here any more
            current.dark = true;
            suit.setProgram({ source: DARK, animation: d.animation });
        }
        var errors = (result.errors || []).map(function (e) {
            return { line: e.line ? pv.toFileLine(e.line) : 0, message: e.message, code: e.code };
        });
        pushValues();
        store.setCompile({ ok: !!result.ok, errors: errors, active: result.active || store.state.compile.active || [] });
        showBanners();
    }

    function scheduleCompile() {
        if (compileTimer) { clearTimeout(compileTimer); }
        compileTimer = setTimeout(function () { compile(true); }, 220);
    }

    function onDoc(change) {
        var d = store.state.doc;
        if (!d || !suit) { drawHandles(); return; }
        if (change.opened) {
            if (compileTimer) { clearTimeout(compileTimer); }
            suit.resetFeedback();
            compile(false);
            source.rewind(st.clock.elapsed());      // the song and the animation start together
            drawHandles();
            return;
        }
        var pv = SM.doc.preview(d.text);
        if (pv.source !== current.source || animSig(d.animation) !== current.animSig) {
            if (change.label === 'typing') { scheduleCompile(); } else { compile(true); }
        } else {
            current.pv = pv;
            pushValues();
        }
        drawHandles();
    }

    function showBanners() {
        var c = store.state.compile;
        if (!c.ok && store.state.doc) {
            var first = c.errors[0] || { line: 0 };
            bannerText.textContent = SM.t((current.dark ? 'stage.errorDark' : 'stage.error') + (first.line ? '' : 'NoLine'), { line: first.line });
            banner.hidden = false;
        } else {
            banner.hidden = true;
        }
        var missing = (suit && suit.missing) || [];
        if (missing.length && store.state.doc) {
            var files = missing.map(function (name) {
                var res = store.state.doc.animation.resources.filter(function (r) { return r.name === name; })[0];
                return res ? res.file : name;
            }).filter(Boolean);
            noteText.textContent = files.length ? SM.t('stage.missing', { files: files.join(', ') }) : SM.t('stage.notPicked');
            giveBtn.hidden = !files.length;
            note.hidden = false;
        } else {
            note.hidden = true;
        }
    }

    // ---- sound
    // The same sum as loud() of kit.js, so a meter shows what a layer that
    // follows the sound gets.
    function loudness(lowHz, highHz) {
        if (!spectrum || inputs.sound === 'off') { return 0; }
        var tex = spectrum.texture;
        var span = Math.log(store.state.engine.audioTopHz / 20);
        var a = Math.log(lowHz / 20) / span, b = Math.log(highHz / 20) / span;
        var sum = 0;
        for (var i = 0; i < 6; i++) {
            var at = util.clamp(util.lerp(a, b, (i + 0.5) / 6), 0, 1) * 511;
            var k = Math.floor(at);
            sum += util.lerp(tex[k], tex[Math.min(k + 1, 511)], at - k);
        }
        return sum / 6;
    }

    function audioFrame(clock) {
        var playing = !st.clock.paused;
        source.sync(clock, playing, st.clock.speed);
        if (inputs.sound === 'music' && inputs.sendBeat) {
            var beat = source.beatAt(clock);
            if (beat !== null && beat !== undefined) {
                st.setMusicClock({ beat: beat + (inputs.beatOffset || 0), bpm: source.state.bpm || inputs.bpm });
                clockWasSet = true;
            }
        } else if (clockWasSet) {
            st.setMusicClock(null);
            clockWasSet = false;
        }
        if (inputs.sound === 'off') { return null; }
        spectrum.advance(clock, function (t) { return source.read(t); });
        return spectrum.texture;
    }

    function setSound(mode, file) {
        var before = inputs.sound;
        function orThrow() { if (source.state.error) { throw new Error(source.state.error); } }
        switching = true;
        var ready = mode === 'file' && file ? source.loadFile(file).then(orThrow) : Promise.resolve();
        return ready.then(function () { return source.setMode(mode); }).then(function () {
            orThrow();
            inputs.sound = mode;
            spectrum.reset();
            source.setVolume(inputs.hear && mode !== 'mic' && mode !== 'off' ? 0.5 : 0);
        }).catch(function (e) {
            inputs.sound = before === mode || before === 'mic' ? 'off' : before;
            source.setMode(inputs.sound);
            ui.toast(e.message, 'error');
        }).then(function () {
            switching = false;
            preview.syncTransport();
        });
    }

    // ---- boop
    var boopDown = false;
    preview.boop = function (down) {
        if (!st || boopDown === down) { return; }
        boopDown = down;
        if (down) { st.press(); } else { st.release(); }
        if (boopBtn) { boopBtn.classList.toggle('sm-btn-on', down); }
    };

    // ---- the handles on the left fin
    // Points are in uv units, like in the shaders: [0, 0] is the middle of the
    // fin, its edge is 0.5 away and y points up.
    function finUv(evt) {
        var b = overlay.getBoundingClientRect();
        var px = (evt.clientX - b.left) * (canvas.width / b.width);
        var py = (evt.clientY - b.top) * (canvas.height / b.height);
        var r = suit.finRect('left');
        return [(px - (r.x + r.w / 2)) / r.w, -(py - (r.y + r.h / 2)) / r.h];
    }

    function uvToPx(uv) {
        var r = suit.finRect('left');
        return [r.x + r.w / 2 + uv[0] * r.w, r.y + r.h / 2 - uv[1] * r.h];
    }

    // Every number of a layer, those that are suit sliders included.
    function valuesOf(layer) {
        var values = {};
        layer.knobs.forEach(function (k) { values[k.name] = k.value; });
        var binds = layer.spec ? layer.spec.binds : {};
        Object.keys(binds).forEach(function (knob) {
            var u = store.uniform(binds[knob]);
            if (u) { values[knob] = u.perFin ? u.left.value : u.value; }
        });
        return values;
    }

    function handlesOf(layer, values) {
        var kind = SM.blocks.kinds[layer.kind];
        var list = kind && layer.spec ? kind.handles(layer.spec) : [];
        if (!list.length && layer.knobs.some(function (k) { return k.name === 'at' && k.type === 'vec2'; })) {
            // written by hand, but it has a place
            list = [{ type: 'move', knob: 'at', plain: true }];
        }
        return list.filter(function (h) { return values[h.knob] !== undefined; });
    }

    function pointOf(layer, h, values) {
        return h.plain ? values[h.knob] : SM.blocks.handlePoint(layer.spec, h, values);
    }

    function moved(layer, h, values, uv) {
        if (!h.plain) { return SM.blocks.handleDrag(layer.spec, h, values, uv); }
        var out = {};
        out[h.knob] = uv.map(function (x) { return Math.round(util.clamp(x, -0.6, 0.6) * 200) / 200; });
        return out;
    }

    function firstOf(list, type) { return list.filter(function (h) { return h.type === type; })[0]; }

    function near(a, b, reach) {
        var x = a[0] - b[0], y = a[1] - b[1];
        return x * x + y * y <= reach * reach;
    }

    // Is this point of the fin on the shape of a layer? Patterns that fill the
    // whole fin never are, those are picked in the list.
    function isOn(layer, uv) {
        if (layer.off) { return false; }
        var values = valuesOf(layer);
        var list = handlesOf(layer, values);
        var move = firstOf(list, 'move'), ring = firstOf(list, 'distance');
        if (!move && !ring) { return false; }
        var size = typeof values.size === 'number' ? Math.abs(values.size) : 0.05;
        var reach = Math.max(0.05, size * 1.1 + 0.02);
        if (move) { return near(uv, pointOf(layer, move, values), reach); }
        var first = pointOf(layer, ring, values), copies = values.count || 1;
        for (var i = 0; i < copies; i++) {
            var a = Math.PI * 2 * i / copies, c = Math.cos(a), s = Math.sin(a);
            if (near(uv, [first[0] * c - first[1] * s, first[0] * s + first[1] * c], reach)) { return true; }
        }
        return false;
    }

    // The layer a press on the fin means: the selected one when it is under the
    // finger, else the one in front.
    function layerAt(uv) {
        var doc = store.parsed();
        if (!doc || doc.format !== 1) { return null; }
        var selected = store.selectedLayer();
        if (selected && isOn(selected, uv)) { return selected; }
        for (var i = doc.layers.length - 1; i >= 0; i--) {
            if (isOn(doc.layers[i], uv)) { return doc.layers[i]; }
        }
        return null;
    }

    function startDrag(evt, layer, h, node) {
        var uv = finUv(evt), at = pointOf(layer, h, valuesOf(layer));
        // a shape that is grabbed off its middle must not jump there
        var grab = h.type === 'move' ? [uv[0] - at[0], uv[1] - at[1]] : [0, 0];
        drag = { layer: layer.name, handle: h, grab: grab, node: node, id: evt.pointerId };
        store.breakUndo();
        node.setPointerCapture(evt.pointerId);
        node.classList.add('sm-dragging');
    }

    function onHandleDown(evt, h, node) {
        var layer = store.selectedLayer();
        if (evt.button || !layer) { return; }
        evt.preventDefault();
        startDrag(evt, layer, h, node);
    }

    function onFinDown(evt) {
        if (evt.button) { return; }
        var layer = layerAt(finUv(evt));
        if (!layer) { return; }
        evt.preventDefault();
        store.select(layer.name);
        var h = firstOf(handlesOf(layer, valuesOf(layer)), 'move');
        if (h) { startDrag(evt, layer, h, finHit); }
    }

    function onPointerMove(evt) {
        if (!drag) {
            finHit.classList.toggle('sm-can-grab', !!layerAt(finUv(evt)));
            return;
        }
        if (evt.pointerId !== drag.id) { return; }
        var layer = store.layer(drag.layer);
        if (!layer) { return; }
        var uv = finUv(evt);
        actions.setKnobs(layer.name, moved(layer, drag.handle, valuesOf(layer), [uv[0] - drag.grab[0], uv[1] - drag.grab[1]]));
    }

    function endDrag(evt) {
        if (!drag || (evt && evt.pointerId !== drag.id)) { return; }
        drag.node.classList.remove('sm-dragging');
        drag = null;
        store.breakUndo();
    }

    // What the dots do, for somebody who can't drag them.
    var KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
    function onHandleKey(evt, h) {
        var step = KEYS[evt.key], layer = store.selectedLayer();
        if (!step || !layer) { return; }
        evt.preventDefault();
        var values = valuesOf(layer), far = evt.shiftKey ? 0.05 : 0.01;
        var at = pointOf(layer, h, values);
        actions.setKnobs(layer.name, moved(layer, h, values, [at[0] + step[0] * far, at[1] + step[1] * far]));
    }

    function makeHandle(layer, h) {
        var meta = layer.knobs.filter(function (k) { return k.name === h.knob; })[0];
        var label = meta && meta.meta && meta.meta.label ? meta.meta.label : util.camelToWords(h.knob);
        var line = h.type === 'move' ? null : svgEl('line', { class: 'sm-handle-line' });
        var node = h.type === 'radius'
            ? svgEl('rect', { class: 'sm-handle', x: -11, y: -11, width: 22, height: 22, rx: 4 })
            : svgEl('circle', { class: 'sm-handle' + (h.type === 'move' ? ' sm-handle-move' : ''), r: h.type === 'move' ? 9 : 12 });
        node.setAttribute('tabindex', '0');
        node.setAttribute('role', 'button');
        node.setAttribute('aria-label', label);
        var title = svgEl('title', {});
        title.textContent = label;
        node.appendChild(title);
        node.addEventListener('pointerdown', function (e) { onHandleDown(e, h, node); });
        node.addEventListener('keydown', function (e) { onHandleKey(e, h); });
        return { h: h, node: node, line: line };
    }

    function drawHandles() {
        if (!handleLayer || !suit) { return; }
        var layer = store.selectedLayer(), doc = store.parsed();
        var values = layer ? valuesOf(layer) : {};
        var list = layer && doc.format === 1 && !layer.off ? handlesOf(layer, values) : [];
        var sig = list.length ? layer.name + '|' + list.map(function (h) { return h.type + ':' + h.knob; }).join(',') : '';
        if (sig !== handleSig) {
            // the fin itself can still be dragging the layer it just selected
            if (drag && drag.node !== finHit) { endDrag(); }
            ui.clear(handleLayer);
            handleSig = sig;
            handleNodes = list.map(function (h) { return makeHandle(layer, h); });
            handleNodes.forEach(function (n) { if (n.line) { handleLayer.appendChild(n.line); } });
            handleNodes.forEach(function (n) { handleLayer.appendChild(n.node); });
        }
        if (!list.length) { return; }
        var middle = firstOf(list, 'move') || firstOf(list, 'distance');
        var from = middle ? uvToPx(pointOf(layer, middle, values)) : uvToPx([0, 0]);
        handleNodes.forEach(function (n, i) {
            var p = uvToPx(pointOf(layer, list[i], values));
            n.h = list[i];
            n.node.setAttribute('transform', 'translate(' + p[0].toFixed(2) + ' ' + p[1].toFixed(2) + ')');
            if (!n.line) { return; }
            var start = list[i].type === 'distance' ? uvToPx([0, 0]) : from;
            n.line.setAttribute('x1', start[0]);
            n.line.setAttribute('y1', start[1]);
            n.line.setAttribute('x2', p[0]);
            n.line.setAttribute('y2', p[1]);
        });
    }

    // ---- status line
    function meter(label) {
        var bar = el('i');
        var node = el('span', {}, [label + ' ', el('span', { class: 'sm-meter' }, [bar])]);
        node.set = function (v) { bar.style.width = Math.round(util.clamp(v, 0, 1) * 100) + '%'; };
        return node;
    }

    function onFrame(info) {
        var now = Date.now();
        if (now - lastStatusAt < 120) { return; }
        lastStatusAt = now;
        statusEls.fps.textContent = info && typeof info.fps === 'number' ? String(Math.round(info.fps)) : '0';
        var mirrorOn = info && info.mirror && info.mirror.on;
        statusEls.mirror.textContent = SM.t(mirrorOn ? 'stage.mirrorOn' : 'stage.mirrorOff');
        var why = 'suitState.mirror.' + (info && info.mirror ? info.mirror.reason : 'empty');
        statusEls.mirror.title = SM.t(why, { setting: info && info.mirror ? info.mirror.setting || '' : '' });
        var look = st.inspect();
        statusEls.boop.set(look.boop || 0);
        statusEls.low.set(loudness(45, 150));
        statusEls.mid.set(loudness(150, 800));
        statusEls.high.set(loudness(800, store.state.engine.audioTopHz));
        var beats = look.beats;
        statusEls.beat.textContent = typeof beats === 'number' && isFinite(beats) ? beats.toFixed(1) : '0.0';
    }

    // ---- "more suit inputs"
    function moreDialog() {
        var body = el('div', { class: 'sm-section-body' });
        var jump = el('div', { class: 'sm-section-body', style: { padding: '0' } });
        jump.hidden = !inputs.sendBeat;
        body.appendChild(ui.select({
            label: SM.t('stage.face'), value: String(inputs.face),
            options: SM.engine.faces.map(function (f, i) { return { value: String(i), label: i + '  ' + f }; }),
            onChange: function (v) { inputs.face = parseInt(v, 10); st.setFace(inputs.face); }
        }));
        body.appendChild(ui.select({
            label: SM.t('stage.fps'), help: SM.t('stage.fpsHint'), value: String(inputs.fps),
            options: [{ value: '0', label: SM.t('stage.fpsFull') }, { value: '60', label: '60' },
                { value: '30', label: '30' }, { value: '20', label: '20' }],
            onChange: function (v) { inputs.fps = parseInt(v, 10); suit.setFpsCap(inputs.fps); }
        }));
        body.appendChild(el('p', { class: 'sm-hint', text: SM.t('stage.fpsHint') }));
        body.appendChild(ui.select({
            label: SM.t('stage.sensors'), value: inputs.sensors,
            options: [{ value: 'unknown', label: SM.t('stage.sensorsUnknown') },
                { value: 'typical', label: SM.t('stage.sensorsTypical') }],
            onChange: function (v) { inputs.sensors = v; applySensors(); }
        }));
        body.appendChild(ui.toggle({
            label: SM.t('stage.sendBeat'), help: SM.t('stage.sendBeatHint'), value: inputs.sendBeat,
            onChange: function (v) { inputs.sendBeat = v; jump.hidden = !v; }
        }));
        body.appendChild(el('p', { class: 'sm-hint', text: SM.t('stage.sendBeatHint') }));
        jump.appendChild(ui.slider({
            label: SM.t('stage.startBeat'), help: SM.t('stage.startBeatHint'), min: 0, max: 800, step: 16,
            value: inputs.beatOffset || 0, integer: true,
            onInput: function (v) { inputs.beatOffset = v; }
        }));
        jump.appendChild(el('p', { class: 'sm-hint', text: SM.t('stage.startBeatHint') }));
        body.appendChild(jump);
        ui.dialog({ title: SM.t('stage.moreTitle'), body: body, actions: [{ label: SM.t('common.close'), kind: 'primary' }] });
    }

    function applySensors() {
        if (inputs.sensors === 'typical') {
            st.setSensors([31.5, 42, 45, 2600]);
            st.setSystem([38, 56, 41, 30]);
        } else {
            st.setSensors(null);
            st.setSystem(null);
        }
    }

    function applyColour() {
        st.setExternalColor({ on: inputs.colourOn, rgb: inputs.colourOn ? inputs.colour : null });
    }

    // ---- building the pane
    var soundSelect, tempoBox, tempoLabel, hearBtn, colourCheck, colourInput;

    preview.syncTransport = function () {
        if (!playBtn) { return; }
        var paused = st.clock.paused;
        ui.clear(playBtn);
        playBtn.appendChild(ui.icon(paused ? 'play' : 'pause'));
        playBtn.title = SM.t(paused ? 'stage.play' : 'stage.pause');
        playBtn.setAttribute('aria-label', playBtn.title);
        soundSelect.value = inputs.sound;
        var music = inputs.sound === 'music';
        tempoLabel.hidden = !music;
        hearBtn.hidden = inputs.sound === 'off' || inputs.sound === 'mic';
        ui.clear(hearBtn);
        hearBtn.appendChild(ui.icon(inputs.hear ? 'sound' : 'mute'));
        hearBtn.classList.toggle('sm-btn-on', inputs.hear);
        hearBtn.title = SM.t(inputs.hear ? 'stage.mute' : 'stage.hear');
        hearBtn.setAttribute('aria-label', hearBtn.title);
        colourInput.disabled = !inputs.colourOn;
    };

    preview.togglePlay = function () {
        if (!st) { return; }
        if (st.clock.paused) { st.clock.resume(); } else { st.clock.pause(); }
        preview.syncTransport();
    };

    preview.mount = function (host) {
        canvas = el('canvas', { 'aria-label': 'the two fins' });
        var view = el('div', { class: 'sm-stage-view' }, [canvas]);
        // the fins and what is wrong with them, in one box that stays in sight on a small screen
        var fins = el('div', { class: 'sm-stage-fins' }, [view]);
        host.appendChild(fins);

        try {
            suit = SM.suit.create(canvas, { gap: 48 });
        } catch (e) {
            suit = null;
        }
        if (!suit) {
            ui.clear(host);
            host.appendChild(el('div', { class: 'sm-empty' }, [el('p', { text: SM.t('stage.noWebgl') })]));
            return;
        }
        preview.suit = suit;
        st = suit.state;

        // show the two fins as round screens
        var L = suit.finRect('left'), R = suit.finRect('right');
        var mask = [L, R].map(function (r) {
            var cx = (r.x + r.w / 2) / canvas.width * 100;
            return 'radial-gradient(circle closest-side at ' + cx.toFixed(4) + '% 50%, #000 99.4%, transparent 100%)';
        }).join(', ');
        canvas.style.webkitMaskImage = mask;
        canvas.style.maskImage = mask;

        overlay = svgEl('svg', { class: 'sm-stage-overlay', viewBox: '0 0 ' + canvas.width + ' ' + canvas.height });
        [L, R].forEach(function (r) {
            overlay.appendChild(svgEl('circle', { class: 'sm-bezel', cx: r.x + r.w / 2, cy: r.y + r.h / 2, r: r.w / 2 + 2 }));
        });
        finHit = svgEl('circle', { class: 'sm-fin-hit', cx: L.x + L.w / 2, cy: L.y + L.h / 2, r: L.w / 2 });
        finHit.addEventListener('pointerdown', onFinDown);
        overlay.appendChild(finHit);
        handleLayer = svgEl('g', {});
        overlay.appendChild(handleLayer);
        overlay.addEventListener('pointermove', onPointerMove);
        overlay.addEventListener('pointerup', endDrag);
        overlay.addEventListener('pointercancel', endDrag);
        view.appendChild(overlay);

        // banners
        bannerText = el('span');
        banner = el('div', { class: 'sm-stage-banner', hidden: true, role: 'alert' }, [
            ui.icon('error'), bannerText,
            ui.button({
                label: SM.t('stage.showError'), small: true,
                onclick: function () { store.emit('showError', store.state.compile.errors[0] || null); }
            })
        ]);
        noteText = el('span');
        var filePick = el('input', { type: 'file', multiple: true, accept: 'image/*,video/*', style: { display: 'none' } });
        filePick.addEventListener('change', function () {
            Array.prototype.forEach.call(filePick.files, function (f) { SM.files.addAsset(f); });
            filePick.value = '';
            compile(true);
        });
        giveBtn = ui.button({ label: SM.t('stage.giveFiles'), small: true, onclick: function () { filePick.click(); } });
        note = el('div', { class: 'sm-stage-banner sm-stage-banner-note', hidden: true }, [
            ui.icon('info'), noteText, filePick, giveBtn
        ]);
        fins.appendChild(banner);
        fins.appendChild(note);

        // transport
        playBtn = ui.button({ icon: 'pause', title: SM.t('stage.pause'), onclick: preview.togglePlay });
        var restartBtn = ui.button({
            icon: 'restart', title: SM.t('stage.restart'),
            onclick: function () { st.restart(); suit.resetFeedback(); source.rewind(st.clock.elapsed()); }
        });
        boopBtn = el('button', { type: 'button', class: 'sm-btn sm-boop', title: SM.t('stage.boopHint') },
            [ui.icon('hand'), el('span', { text: SM.t('stage.boop') })]);
        boopBtn.addEventListener('pointerdown', function (e) {
            try { boopBtn.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
            preview.boop(true);
        });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (name) {
            boopBtn.addEventListener(name, function () { preview.boop(false); });
        });
        boopBtn.addEventListener('keydown', function (e) {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); preview.boop(true); }
        });
        boopBtn.addEventListener('keyup', function (e) {
            if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); preview.boop(false); }
        });

        var soundFile = el('input', { type: 'file', accept: 'audio/*', style: { display: 'none' } });
        soundFile.addEventListener('change', function () {
            var f = soundFile.files[0];
            soundFile.value = '';
            if (f) { inputs.hear = true; setSound('file', f); } else { preview.syncTransport(); }
        });
        soundSelect = el('select', { class: 'sm-select', 'aria-label': SM.t('stage.sound') }, [
            el('option', { value: 'off', text: SM.t('stage.soundOff') }),
            el('option', { value: 'music', text: SM.t('stage.soundMusic') }),
            el('option', { value: 'mic', text: SM.t('stage.soundMic') }),
            el('option', { value: 'file', text: SM.t('stage.soundFile') })
        ]);
        soundSelect.addEventListener('change', function () {
            var v = soundSelect.value;
            if (v === 'file') { soundSelect.value = inputs.sound; soundFile.click(); return; }
            setSound(v);
        });
        tempoBox = el('input', { type: 'number', class: 'sm-num', min: 40, max: 220, step: 1, value: inputs.bpm, 'aria-label': SM.t('stage.tempo') });
        tempoBox.addEventListener('change', function () {
            var v = util.clamp(Math.round(parseFloat(tempoBox.value) || 120), 40, 220);
            tempoBox.value = String(v);
            inputs.bpm = v;
            source.setMusic({ bpm: v });
        });
        tempoLabel = el('label', {}, [SM.t('stage.tempo'), tempoBox]);
        hearBtn = ui.button({
            icon: 'sound', title: SM.t('stage.mute'),
            onclick: function () {
                inputs.hear = !inputs.hear;
                source.setVolume(inputs.hear && inputs.sound !== 'mic' ? 0.5 : 0);
                preview.syncTransport();
            }
        });

        colourCheck = el('input', { type: 'checkbox', class: 'sm-check' });
        colourCheck.addEventListener('change', function () {
            inputs.colourOn = colourCheck.checked;
            applyColour();
            preview.syncTransport();
        });
        colourInput = el('input', { type: 'color', class: 'sm-colour', value: util.rgbToHex(inputs.colour), 'aria-label': SM.t('stage.suitColour') });
        colourInput.addEventListener('input', function () {
            inputs.colour = util.hexToRgb(colourInput.value);
            applyColour();
        });

        // what belongs together moves to the next line together
        function group(parts) { return el('div', { class: 'sm-transport-group' }, parts); }
        host.appendChild(el('div', { class: 'sm-transport' }, [
            group([playBtn, restartBtn, boopBtn]),
            group([el('label', {}, [ui.icon('music'), soundSelect]), soundFile, tempoLabel, hearBtn]),
            group([el('label', { title: SM.t('stage.suitColourHint') }, [colourCheck, SM.t('stage.suitColour')]), colourInput]),
            group([ui.button({ icon: 'sliders', label: SM.t('stage.more'), onclick: moreDialog })])
        ]));

        // status
        statusEls.fps = el('b', { text: '0' });
        statusEls.mirror = el('span');
        statusEls.boop = meter(SM.t('stage.boop'));
        statusEls.low = meter(SM.t('stage.low'));
        statusEls.mid = meter(SM.t('stage.mid'));
        statusEls.high = meter(SM.t('stage.high'));
        statusEls.beat = el('b', { text: '0.0' });
        host.appendChild(el('div', { class: 'sm-status' }, [
            el('span', {}, [statusEls.fps, ' ' + SM.t('stage.fpsLabel')]),
            statusEls.mirror,
            statusEls.boop, statusEls.low, statusEls.mid, statusEls.high,
            el('span', {}, [SM.t('stage.beat') + ' ', statusEls.beat])
        ]));

        // sound chain
        source = SM.audio.createSource();
        preview.source = source;
        spectrum = new SM.audio.Spectrum(store.state.engine.audio || SM.audio.settingsFromConfig(undefined));
        source.setMusic({ bpm: inputs.bpm });
        source.on('change', function (s) {
            // the microphone was pulled out, or the browser took the sound away
            if (switching || !s.error) { return; }
            ui.toast(s.error, 'warning');
            if (s.mode === 'mic') { setSound('off'); }
        });
        suit.setAudio(audioFrame);
        suit.setResourceLoader(function (res) { return SM.files.loadResource(res); });

        suit.on('frame', onFrame);
        suit.on('lost', function () { ui.toast(SM.t('stage.lost'), 'warning'); });
        suit.on('restored', function () { if (store.state.doc) { compile(true); } });
        suit.on('resources', function () { showBanners(); });

        store.on('doc', onDoc);
        store.on('selection', drawHandles);
        store.on('open', function () { if (!store.state.doc) { drawHandles(); showBanners(); } });
        store.on('engine', function (engine) {
            if (engine.audio) { spectrum.setSettings(engine.audio); }
            st.setMirrorMode(engine.mirrorMode);
            st.setGlideSeconds(engine.glideSeconds);
        });
        store.on('assets', function () { if (store.state.doc) { compile(true); } });

        applySensors();
        applyColour();
        setSound('music');      // muted, so everything that follows the sound moves from the start
        suit.start();
    };
})(typeof window !== 'undefined' ? window : globalThis);
