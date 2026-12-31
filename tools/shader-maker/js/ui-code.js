// Shader maker, the code panel under the fins. Four views of what is open: the
// code of the selected layer, the whole file, the config entry and the checks.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui = SM.ui || {};
    var store = SM.store;
    var actions = SM.actions;

    SM.strings.add('en', {
        'code.tabs': 'Code and checks',
        'code.tabLayer': 'This layer',
        'code.tabFile': 'Whole file',
        'code.tabEntry': 'Config entry',
        'code.tabChecks': 'Checks',
        'code.nothing': 'Nothing is open yet. The code of your animation will show up here.',
        'code.noLayer': 'There is no layer to show. All the code is in "Whole file".',

        'code.copy': 'Copy',
        'code.copyHint': 'Copy this code',
        'code.copyEntry': 'Copy the entry',
        'code.copied': 'Copied',
        'code.copyFailed': 'The browser did not let us copy. Click in the text, press Ctrl or Cmd A, then Ctrl or Cmd C.',
        'code.tidy': 'Tidy up',
        'code.tidyHint': 'Adds what the code uses but does not declare, removes what the tool added and nobody uses',
        'code.tidyDone': 'Tidied up. Undo brings the old version back.',
        'code.tidyNothing': 'Already tidy, there was nothing to change.',

        'code.layerSliders': 'The named numbers at its top are its sliders.',
        'code.layerNoSliders': 'It has no named numbers at its top, so it has no sliders.',
        'code.layerOff': 'It is switched off, so nothing you change here shows on the fins.',
        'code.hold': 'Not finished yet, the fins still show the last version that worked',
        'code.goBack': 'Go back to it',
        'code.goBackHint': 'Takes out what you typed since then',

        'code.fileTool': 'The whole file, as it gets saved. Keep the lines that start with // ---- so the tool finds the layers.',
        'code.fileHand': 'This animation was written by hand. Here is all of its code, the fins follow as you type.',
        'code.fileBroken': 'The tool can\'t find the layers any more. {why}',
        'code.fileBrokenUndo': 'The tool can\'t find the layers any more, Undo brings them back. {why}',

        'code.entrySave': 'The save button puts this in config.yaml for you.',
        'code.entryByHand': 'This goes in config.yaml, in the part with the animations. The save button gives it to you as a file.',

        'code.allGood': 'All good. Nothing here would trip the suit.',
        'code.line': 'line {n}',
        'code.lineHint': 'Show this line in the code',
        'code.waiting': 'The code of "{name}" is not finished. Until it is, the fins and the save button use the version before it.',
        'code.waitingShow': 'show it',
        'code.isError': 'Has to be fixed',
        'code.isWarning': 'Worth a look',
        'code.isInfo': 'Good to know',

        // why a layer is not finished
        'code.why.marker': 'Here goes the name of the layer, like this: // ---- ring',
        'code.why.name': 'A name has only letters, digits and spaces, and starts with a letter.',
        'code.why.reserved': 'The tool needs the name "{name}" for itself. Pick another one.',
        'code.why.taken': 'Another layer is already called "{name}". Pick another name.',
        'code.why.comment': 'This /* has no */ yet, so it hides everything after it.',
        'code.why.open': 'This {what} has no {other} yet.',
        'code.why.extra': 'This {what} has no {other} before it.',
        'code.why.block': 'Here should be the { that opens the layer.',
        'code.why.outside': 'This sits outside the { } of the layer. Move it in between.',
        'code.why.second': 'A second layer starts here. Put it in "Whole file" instead.',
        'code.why.section': 'The tool needs a line like this for itself. Write it another way.',
        'code.why.alone': 'The {what} of the layer needs a line of its own.',
        'code.why.shape': 'A layer is its name line, then one block between { and }. This is something else.',

        // the most common errors, in plain words
        'code.glsl.unknown': 'Nothing is called "{what}" here. Check the spelling, big and small letters count.',
        'code.glsl.call': '"{what}" can\'t work with what is between its brackets. Check how many values it gets, and in which order.',
        'code.glsl.syntax': 'Something is missing or too much near "{what}". Often it is the semicolon at the end of the line above.',
        'code.glsl.twice': 'The name "{what}" is already taken in this block. Pick another one.',
        'code.glsl.fixed': 'This tries to change a number that is fixed. Make a new one with "float", and change that.',
        'code.glsl.dot': 'A number needs a dot here. Write 2.0 and not 2.',
        'code.glsl.mix': 'Two things of a different kind are mixed here, like a colour and a single number.'
    });

    var code = ui.code = {};

    // ---- is what was typed still one whole layer?
    // The code of a layer only goes in the file when it reads as exactly one
    // layer. Everything on the way there (a bracket that is still open, a name
    // that is half typed) waits in the editor. No page in this part, only text.

    var RESERVED = ['inputs from the suit', 'suit sliders', 'kit', 'signals', 'background', 'finish'];
    var MARKER = /^[ \t]*\/\/ ---- ?(.*)$/;
    var LAYER_LINE = /^[ \t]*\/\/ @layer\b/;
    var BLOCK_START = /^(?:if\s*\(\s*false\s*\)\s*)?\{/;
    var PAIR = { '(': ')', '[': ']', '{': '}', ')': '(', ']': '[', '}': '{' };

    // The name in a "// ---- name: note" line, '' without a name, null for any other line.
    function nameIn(line) {
        var m = MARKER.exec(line || '');
        return m ? m[1].split(':')[0].trim() : null;
    }

    function isReserved(name) { return RESERVED.indexOf(name.toLowerCase()) >= 0; }

    function unix(s) { return s.replace(/\r\n?/g, '\n'); }
    function squeeze(s) { return s.replace(/\s+/g, ' ').trim(); }
    function lineAt(text, offset) { return text.slice(0, offset).split('\n').length; }

    // Comments become spaces, so that a bracket in a comment does not count.
    // openAt is where a comment starts that never stops, or -1.
    function withoutComments(text) {
        var openAt = -1;
        var out = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, function (m, at) {
            if (m.charAt(1) === '*' && (m.length < 4 || m.slice(-2) !== '*/')) { openAt = at; }
            return m.replace(/[^\n]/g, ' ');
        });
        return { text: out, openAt: openAt };
    }

    // Follows the brackets. Gives {end}, the place where the first { } block
    // stops, or {reason, what, line} for one without a partner.
    // When a } closes a { that sits deeper or less deep than itself, that pair
    // is where the missing or extra one hides, so that is the line to look at.
    function followBrackets(text) {
        var stack = [], end = -1, odd = null, offset = 0;
        var lines = text.split('\n');
        for (var n = 0; n < lines.length; n++) {
            var line = lines[n];
            var indent = /^[ \t]*/.exec(line)[0].length;
            for (var i = indent; i < line.length; i++) {
                var c = line.charAt(i);
                if (c === '(' || c === '[' || c === '{') {
                    stack.push({ what: c, line: n + 1, indent: indent });
                } else if (c === ')' || c === ']' || c === '}') {
                    var top = stack[stack.length - 1];
                    if (c === '}' && top && top.what !== '{') {
                        return { reason: 'open', what: top.what, line: top.line };
                    }
                    if (!top || top.what !== PAIR[c]) {
                        return { reason: 'extra', what: c, line: c === '}' && odd ? odd.to : n + 1 };
                    }
                    stack.pop();
                    if (c === '}') {
                        if (!odd && i === indent && top.indent !== indent) { odd = { from: top.line, to: n + 1 }; }
                        if (!stack.length && end < 0) { end = offset + i + 1; }
                    }
                }
            }
            offset += line.length + 1;
        }
        if (stack.length) {
            var last = stack[stack.length - 1];
            return { reason: 'open', what: last.what, line: last.what === '{' && odd ? odd.from : last.line };
        }
        return { end: end };
    }

    // text: the whole file. layer: the layer as SM.doc.parse(text) gave it.
    // chunk: what stands in the editor in its place now. Gives
    //   {action: 'apply', chunk}                    whole, this can go in the file
    //   {action: 'hold', reason, line, what, name}  not yet. line counts from the
    //                                               top of the chunk
    code.judge = function (text, layer, chunk) {
        var typed = unix(chunk);
        var lines = typed.split('\n');
        var first = 0;
        while (first < lines.length && !lines[first].trim()) { first++; }

        function hold(reason, line, more) {
            var out = { action: 'hold', reason: reason, line: util.clamp(line, 1, lines.length) };
            Object.keys(more || {}).forEach(function (k) { out[k] = more[k]; });
            return out;
        }

        // the name line
        var name = nameIn(lines[first]);
        if (!name) { return hold('marker', first + 1); }
        if (!/^[A-Za-z][A-Za-z0-9 ]*$/.test(name)) { return hold('name', first + 1, { name: name }); }
        if (isReserved(name)) { return hold('reserved', first + 1, { name: name }); }
        var before = SM.doc.parse(text);
        var taken = before.layers.some(function (l, i) {
            return i !== layer.index && l.name.toLowerCase() === name.toLowerCase();
        });
        if (taken) { return hold('taken', first + 1, { name: name }); }

        // comments and brackets
        var bare = withoutComments(typed);
        if (bare.openAt >= 0) { return hold('comment', lineAt(typed, bare.openAt)); }
        var brackets = followBrackets(bare.text);
        if (brackets.reason) { return hold(brackets.reason, brackets.line, { what: brackets.what }); }

        // one block right under the name, and nothing after it
        var start = bare.text.search(/\S/);
        var under = first + 1;
        if (LAYER_LINE.test(lines[under] || '')) { under++; }
        if (start < 0) { return hold('block', under + 1); }
        var blockLine = lineAt(typed, start);
        if (!BLOCK_START.test(bare.text.slice(start))) { return hold('block', blockLine); }
        var rest = typed.slice(brackets.end).search(/\S/);
        if (rest >= 0) {
            var restLine = lineAt(typed, brackets.end + rest);
            return hold(nameIn(lines[restLine - 1]) ? 'second' : 'outside', restLine);
        }

        // The last word goes to the reader of the file: the same layers as
        // before, and only this one may look different. Blank lines around the
        // layer are not part of it, they would pile up with every key.
        var old = unix(text.slice(layer.start, layer.end));
        var from = first ? lines.slice(0, first).join('\n').length + 1 : 0;
        var put = /^(?:[ \t]*\n)*/.exec(old)[0] + typed.slice(from, brackets.end) + /\s*$/.exec(old)[0];
        if (/\r\n/.test(text)) { put = put.replace(/\n/g, '\r\n'); }
        var after = SM.doc.parse(text.slice(0, layer.start) + put + text.slice(layer.end));
        var fits = after.format === before.format && after.layers.length === before.layers.length &&
            after.layers.every(function (l, i) {
                if (i === layer.index) { return squeeze(l.text) === squeeze(put); }
                return l.name === before.layers[i].name && l.text === before.layers[i].text;
            });
        if (fits) { return { action: 'apply', chunk: put }; }
        for (var i = first + 1; i < lines.length; i++) {
            var inner = nameIn(lines[i]);
            if (inner) { return hold(isReserved(inner) ? 'section' : 'second', i + 1); }
        }
        var endLine = lineAt(typed, brackets.end - 1);
        var bareLines = bare.text.split('\n');
        if (!/^\s*(?:if\s*\(\s*false\s*\)\s*)?\{\s*$/.test(bareLines[blockLine - 1])) { return hold('alone', blockLine, { what: '{' }); }
        if (bareLines[endLine - 1].trim() !== '}') { return hold('alone', endLine, { what: '}' }); }
        return hold('shape', Math.min(under + 1, blockLine));
    };

    // ---- a layer can also change somewhere else (a slider, a new name) while
    // its code is half typed

    // The lines that differ: a from..toA became b from..toB, counted from 0.
    function changedLines(a, b) {
        var from = 0, toA = a.length, toB = b.length;
        while (from < toA && from < toB && a[from] === b[from]) { from++; }
        while (toA > from && toB > from && a[toA - 1] === b[toB - 1]) { toA--; toB--; }
        return { from: from, toA: toA, toB: toB };
    }

    // base: the layer when the typing started. typed: what the person made of
    // it. next: what the layer is now. Gives the typed text with the change from
    // elsewhere in it, or null when both touched the same lines.
    code.carryOver = function (base, typed, next) {
        var a = unix(base).split('\n'), mine = unix(typed).split('\n'), theirs = unix(next).split('\n');
        var m = changedLines(a, mine), t = changedLines(a, theirs);
        var count = t.toA - t.from;
        var fresh = theirs.slice(t.from, t.toB);
        var at = -1;
        if (t.toA <= m.from) { at = t.from; } else if (t.from >= m.toA) { at = t.from + m.toB - m.toA; }
        if (at >= 0) { return mine.slice(0, at).concat(fresh, mine.slice(at + count)).join('\n'); }
        // in the middle of the typed part: fine as long as each line it changes
        // still stands there once, word for word
        if (fresh.length !== count) { return null; }
        for (var i = 0; i < count; i++) {
            var was = a[t.from + i];
            if (was === fresh[i]) { continue; }
            var hit = mine.indexOf(was);
            if (hit < 0 || mine.indexOf(was, hit + 1) >= 0) { return null; }
            mine[hit] = fresh[i];
        }
        return mine.join('\n');
    };

    // Where a line of the layer went in the half typed text. 0 when it is part
    // of what was typed over.
    code.followLine = function (base, typed, line) {
        var c = changedLines(unix(base).split('\n'), unix(typed).split('\n'));
        if (line <= c.from) { return line; }
        return line > c.toA ? line + c.toB - c.toA : 0;
    };

    // ---- the panel
    var TABS = ['layer', 'file', 'entry', 'checks'];
    var STEP_MS = 1500;         // a pause this long starts a new undo step, like in store.js
    var PATIENCE_MS = 700;      // the hands rest this long before we say "not finished"

    var host, head, tabs, copyBtn, emptyNote;
    var panes = {};             // tab id -> its part of the page
    var editors = {};           // 'layer' and 'file', made when first shown
    var editorHosts = {};
    var strip = {};             // the line above the code of the layer
    var fileStrip, fileNote, entryNote, entryBox;
    var checks = { good: null, list: null, items: [], sig: null, fixed: null };

    var shown = 'layer';        // the tab on screen
    var home = 'layer';         // the code tab the person picked last
    var pushedOut = false;      // "Whole file" shows only because there is no layer
    var seen = { doc: null, text: null };       // what the last 'doc' event was about
    var view = null;            // what the layer editor holds: {name, line, text, from}
    var fileText = null;        // what the file editor holds
    var windowsLines = false;   // the file came with \r\n line ends, they stay
    var markSig = {};
    var typing = false;         // the change on its way comes from the layer editor
    var drafts = Object.create(null);
    var tellTimer = null;
    var names = [];             // the layers at the last look, to notice a new name
    var lastPicked = null;      // the selected layer before the file was typed in

    function put(node, text) { if (node.textContent !== text) { node.textContent = text; } }

    function textOf(layer) { return SM.doc.layerText(store.state.doc.text, layer.name); }

    // A text without the blank lines around it.
    function core(s) { return unix(s).replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, ''); }

    function canShowLayer() {
        var doc = store.parsed();
        return !!doc && doc.format === 1 && !!store.selectedLayer();
    }

    // ---- drafts: what was typed in a layer and is not whole yet
    // A draft is {base, texts, at, time, judged, told}. texts are the versions
    // typed so far, so that undo can go back through them. at is the one on
    // screen, -1 is the layer as the file has it. base is the layer's text they
    // grew from. time is when the last key was hit.

    function heldText(name) {
        var d = drafts[name];
        return d && d.at >= 0 ? d.texts[d.at] : null;
    }

    function keepDraft(layer, typed, verdict) {
        var d = drafts[layer.name];
        if (!d || d.at < 0) { d = drafts[layer.name] = { base: textOf(layer), texts: [], at: -1, time: 0, told: false }; }
        var now = Date.now();
        if (d.at >= 0 && now - d.time < STEP_MS) {
            d.texts = d.texts.slice(0, d.at).concat([typed]);
        } else {
            d.texts = d.texts.slice(0, d.at + 1).concat([typed]).slice(-100);
        }
        d.at = d.texts.length - 1;
        d.time = now;
        d.judged = { text: store.state.doc.text, typed: typed, verdict: verdict };
    }

    function verdictOf(layer) {
        var d = drafts[layer.name], text = store.state.doc.text, typed = heldText(layer.name);
        if (d.judged.text !== text || d.judged.typed !== typed) {
            d.judged = { text: text, typed: typed, verdict: code.judge(text, layer, typed) };
        }
        return d.judged.verdict;
    }

    // Nobody in the middle of vec3(0.1, 0.2 needs to hear that it is not
    // finished. It is said when the hands rest, and then stays until it is.
    function tellWhenResting() {
        var now = Date.now(), wait = 0;
        Object.keys(drafts).forEach(function (name) {
            var d = drafts[name];
            if (d.at < 0 || d.told) { return; }
            var left = d.time + PATIENCE_MS - now;
            if (left <= 0) { d.told = true; } else { wait = wait ? Math.min(wait, left) : left; }
        });
        clearTimeout(tellTimer);
        if (wait) { tellTimer = setTimeout(sync, wait); }
    }

    // Undo and redo inside a draft. False when there is no step left that way.
    function stepDraft(by) {
        var d = view && drafts[view.name];
        if (!d || d.at + by < -1 || d.at + by >= d.texts.length) { return false; }
        d.at += by;
        d.time = 0;
        sync();
        return true;
    }

    // The layers changed. What we remember about a layer goes along when it got
    // another name, in its name line or in another panel, and its draft also
    // takes the values that were changed somewhere else.
    function followLayers(change) {
        var now = store.parsed().layers.map(function (l) { return l.name; });
        if (now.length === names.length) {
            now.forEach(function (name, i) {
                var was = names[i];
                if (now.indexOf(was) >= 0) { return; }
                if (drafts[was]) {
                    drafts[name] = drafts[was];
                    delete drafts[was];
                }
                if (view && view.name === was) { view.name = name; }
            });
        }
        if (now.length) { names = now; }
        if (change.label === 'reset layer') { delete drafts[store.state.selection]; }
        Object.keys(drafts).forEach(function (name) {
            var layer = store.layer(name), d = drafts[name];
            if (!layer) {
                // while the whole file is typed in, a layer can be gone for a moment
                if (change.source !== 'code') { delete drafts[name]; }
                return;
            }
            var next = textOf(layer);
            if (next === d.base) { return; }
            if (d.at < 0) { delete drafts[name]; return; }
            d.texts = d.texts.map(function (t) {
                var carried = code.carryOver(d.base, t, next);
                return carried === null ? t : carried;
            });
            d.base = next;
        });
    }

    // Names of the layers whose code is half typed, so not in the file yet.
    code.unfinished = function () {
        return Object.keys(drafts).filter(function (name) { return heldText(name) !== null && store.layer(name); });
    };

    function why(verdict) {
        return SM.t('code.why.' + verdict.reason, { what: verdict.what, other: PAIR[verdict.what], name: verdict.name });
    }

    // ---- typing
    function onLayerTyped(typed) {
        var layer = view && store.layer(view.name);
        if (!layer) { return; }
        typing = true;
        try {
            view.text = typed;
            var verdict = code.judge(store.state.doc.text, layer, typed);
            if (verdict.action === 'apply') {
                delete drafts[view.name];
                if (unix(verdict.chunk) !== unix(textOf(layer)) && !actions.replaceLayer(view.name, verdict.chunk, 'code')) {
                    verdict = { action: 'hold', reason: 'shape', line: 1 };
                }
            }
            if (verdict.action === 'hold') { keepDraft(layer, typed, verdict); }
            sync();
        } finally {
            typing = false;
        }
    }

    function onFileTyped(typed) {
        var layer = store.selectedLayer();
        if (layer) { lastPicked = { name: layer.name, index: layer.index, count: store.parsed().layers.length }; }
        fileText = windowsLines ? unix(typed).replace(/\n/g, '\r\n') : typed;
        actions.setText(fileText, 'code');
        // Half typed, the file can lose its layers for a moment. When they are
        // back, the same one gets selected again.
        var layers = store.parsed().layers;
        if (!lastPicked || !layers.length) { return; }
        var same = store.layer(lastPicked.name) || (layers.length === lastPicked.count ? layers[lastPicked.index] : null);
        if (same) { store.select(same.name); }
    }

    function editorFor(id) {
        if (!editors[id]) {
            var ed = editors[id] = SM.editor.create(editorHosts[id], { firstLine: 1 });
            ed.onChange(id === 'layer' ? onLayerTyped : onFileTyped);
            ed.onUndo(function () { if (id !== 'layer' || !stepDraft(-1)) { store.undo(); } });
            ed.onRedo(function () { if (id !== 'layer' || !stepDraft(1)) { store.redo(); } });
        }
        return editors[id];
    }

    function setMarks(id, list) {
        var sig = JSON.stringify(list);
        if (sig === markSig[id]) { return; }
        markSig[id] = sig;
        editors[id].setMarks(list);
    }

    // The checks that point at a line, as marks for an editor. toLine gives the
    // editor's own line for a line of the file, 0 when it is not in there.
    function marksOf(list, toLine) {
        return list.map(function (c) {
            return { line: c.line ? toLine(c.line) : 0, level: c.level, message: c.message };
        }).filter(function (m) { return m.line > 0; });
    }

    // ---- "This layer"
    function syncLayer(list) {
        var layer = store.selectedLayer();
        var ed = editorFor('layer');
        var held = heldText(layer.name);
        var text = held === null ? textOf(layer) : held;
        var stays = !!view && view.name === layer.name;
        // what the person typed is left alone, also when the file has it with
        // other spaces or without the blank lines around it
        var same = stays && (text === view.from || core(text) === core(view.text) ||
            (typing && squeeze(text) === squeeze(view.text)));
        if (!stays) { store.breakUndo(); }
        if (!stays || view.line !== layer.line) { ed.setFirstLine(layer.line); }
        if (!same) {
            ed.setValue(text, { keepScroll: stays });
            markSig.layer = null;
        }
        view = { name: layer.name, line: layer.line, text: same ? view.text : text, from: text };

        var verdict = held === null ? null : verdictOf(layer);
        if (verdict && verdict.action === 'apply') {
            // something else changed and now it fits, like a name that is free again
            setTimeout(retry, 0);
            verdict = null;
        }
        if (verdict && !drafts[layer.name].told) { verdict = null; }
        var marks = marksOf(list, function (line) {
            if (line < layer.line || line > layer.endLine) { return 0; }
            line -= layer.line - 1;
            return held === null ? line : code.followLine(drafts[layer.name].base, held, line);
        });
        if (verdict) { marks.push({ line: verdict.line, level: 'warning', message: why(verdict) }); }
        setMarks('layer', marks);

        strip.calm.hidden = !!verdict;
        strip.hold.hidden = !verdict;
        put(strip.heard, verdict ? SM.t('code.hold') : '');
        if (verdict) {
            strip.at = verdict.line;
            put(strip.why, why(verdict));
            strip.why.title = strip.why.textContent;
            put(strip.whyLine, SM.t('code.line', { n: layer.line + verdict.line - 1 }));
        } else {
            put(strip.name, layer.name);
            put(strip.note, layer.note || '');
            strip.says.title = SM.t(layer.off ? 'code.layerOff' : (layer.knobs.length ? 'code.layerSliders' : 'code.layerNoSliders'));
            put(strip.says, strip.says.title);
        }
    }

    function retry() {
        if (view && shown === 'layer' && heldText(view.name) !== null && store.state.selection === view.name) { onLayerTyped(view.text); }
    }

    // ---- "Whole file"
    function syncFile(list) {
        var text = store.state.doc.text, doc = store.parsed();
        var ed = editorFor('file');
        if (fileText !== text) {
            ed.setValue(text, { keepScroll: fileText !== null });
            fileText = text;
            markSig.file = null;
        }
        var last = text.split('\n').length;
        setMarks('file', marksOf(list, function (line) { return line <= last ? line : 0; }));
        var broken = doc.format !== 1 && doc.problems.length > 0;
        fileStrip.classList.toggle('sm-code-strip-hold', broken);
        if (broken) {
            put(fileNote, SM.t(store.canUndo() ? 'code.fileBrokenUndo' : 'code.fileBroken', { why: doc.problems.join(' ') }));
        } else {
            put(fileNote, SM.t(doc.format === 1 ? 'code.fileTool' : 'code.fileHand'));
        }
        fileNote.title = fileNote.textContent;
    }

    // ---- "Config entry"
    function syncEntry() {
        put(entryNote, SM.t(store.state.mode === 'server' ? 'code.entrySave' : 'code.entryByHand'));
        entryNote.title = entryNote.textContent;
        put(entryBox, SM.config.renderEntry(store.state.doc.animation));
    }

    // ---- "Checks"

    // Browsers word their errors for programmers. The common ones, said simply.
    var GLSL = [
        [/'([^']*)'\s*:\s*undeclared identifier/, 'unknown'],
        [/'([^']*)'\s*:\s*no matching overloaded function/, 'call'],
        [/'([^']+)'\s*:\s*syntax error/, 'syntax'],
        [/'([^']*)'\s*:\s*redefinition/, 'twice'],
        [/can't modify a (?:const|uniform)/, 'fixed'],
        [/'const int'[^]*float|float[^]*'const int'/, 'dot'],
        [/cannot convert from|wrong operand types|dimension mismatch/, 'mix']
    ];

    code.plainError = function (message) {
        for (var i = 0; i < GLSL.length; i++) {
            var m = GLSL[i][0].exec(message);
            if (m) { return SM.t('code.glsl.' + GLSL[i][1], { what: m[1] }); }
        }
        return message;
    };

    // Everything there is to say, the worst first.
    // [{level, message, raw, line, layer, fix}]
    function listChecks() {
        var lints = store.state.lints, list = [];
        store.state.compile.errors.forEach(function (e) {
            // the check of the suit's rules says this one better, and can fix it
            if (e.code === 'wrongType' && lints.some(function (l) {
                return l.line === e.line && (l.code === 'builtinType' || l.code === 'sumType');
            })) { return; }
            var said = code.plainError(e.message);
            list.push({ level: 'error', message: said, raw: said === e.message ? '' : e.message, line: e.line || 0 });
        });
        ['error', 'warning', 'info'].forEach(function (level) {
            if (level === 'warning') {
                code.unfinished().forEach(function (name) {
                    if (!drafts[name].told) { return; }
                    list.push({ level: level, message: SM.t('code.waiting', { name: name }), raw: '', line: 0, layer: name });
                });
            }
            lints.forEach(function (l) {
                if (l.level === level) { list.push({ level: level, message: l.message, raw: '', line: l.line || 0, fix: l.fix }); }
            });
        });
        return list;
    }

    function syncBadges(list) {
        function count(level) { return list.filter(function (c) { return c.level === level; }).length; }
        var errors = count('error');
        tabs.setBadge('checks', String(errors || count('warning') || ''), errors ? 'error' : 'warning');
        var mine = canShowLayer() ? drafts[store.state.selection] : null;
        tabs.setBadge('layer', mine && mine.at >= 0 && mine.told ? '!' : '', 'warning');
    }

    var LEVEL_NAME = { error: 'code.isError', warning: 'code.isWarning', info: 'code.isInfo' };

    function checkRow(c, i) {
        var level = SM.t(LEVEL_NAME[c.level]);
        var said = el('div', { class: 'sm-code-check-text' }, [el('p', { text: c.message })]);
        if (c.raw) { said.appendChild(el('p', { class: 'sm-code-raw', text: c.raw })); }
        var row = el('li', { class: 'sm-code-check sm-code-check-' + c.level }, [
            el('span', { class: 'sm-code-check-icon', role: 'img', title: level, 'aria-label': level }, [ui.icon(c.level)]),
            said
        ]);
        if (c.line || c.layer) {
            row.appendChild(el('button', {
                type: 'button', class: 'sm-code-link', title: SM.t('code.lineHint'),
                text: c.layer ? SM.t('code.waitingShow') : SM.t('code.line', { n: c.line }),
                onclick: function () { if (c.layer) { showDraft(c.layer); } else { code.goTo(c.line); } }
            }));
        }
        if (c.fix) {
            row.appendChild(ui.button({
                label: c.fix.label, small: true,
                onclick: function () {
                    // The list is worked out again a moment later. Until then a
                    // second click must not fix the same thing twice.
                    var fix = checks.items[i].fix;
                    if (fix === checks.fixed) { return; }
                    checks.fixed = fix;
                    actions.applyFix(fix);
                }
            }));
        }
        return row;
    }

    function syncChecks(list) {
        checks.items = list;
        var sig = JSON.stringify(list.map(function (c) { return [c.level, c.message, c.raw, c.line, c.layer, c.fix && c.fix.label]; }));
        if (sig === checks.sig) { return; }
        checks.sig = sig;
        var had = Array.prototype.indexOf.call(checks.list.querySelectorAll('button'), document.activeElement);
        checks.good.hidden = list.some(function (c) { return c.level !== 'info'; });
        ui.clear(checks.list);
        list.forEach(function (c, i) { checks.list.appendChild(checkRow(c, i)); });
        if (had >= 0) {
            var now = checks.list.querySelectorAll('button');
            (now[Math.min(had, now.length - 1)] || tabButton('checks')).focus();
        }
    }

    // ---- which tab, and going to a line
    function tabButton(id) { return tabs.children[TABS.indexOf(id)]; }

    // With no layer to show, "Whole file" takes the place of "This layer" until
    // there is one again. Never away from under somebody who types in the file.
    // A jump to a line can also end up there. That is not a choice either, so the
    // next animation starts at the tab the person picked.
    function chooseTab(change) {
        if (shown === 'layer' && !canShowLayer()) {
            shown = 'file';
            pushedOut = true;
        } else if (shown === 'file' && home === 'layer' && canShowLayer()) {
            var free = change.source !== 'code' && !panes.file.contains(document.activeElement);
            if (change.opened || (pushedOut && free)) {
                shown = 'layer';
                pushedOut = false;
            }
        }
    }

    // id: 'layer', 'file', 'entry' or 'checks'
    code.show = function (id) {
        shown = id;
        pushedOut = false;
        sync();
    };

    function lookAt(id, line) {
        code.show(id);
        var ed = editors[shown];
        if (!ed) { return; }
        ed.focus();
        if (line > 0) { ed.reveal(line); }
    }

    // Opens the code at a line of the file: in its layer, or in the whole file
    // for somebody who works there and for a line that is in no layer.
    code.goTo = function (line) {
        var doc = store.parsed();
        if (!doc) { return; }
        var layer = null;
        if (doc.format === 1 && home === 'layer' && shown !== 'file') {
            layer = doc.layers.filter(function (l) { return line >= l.line && line <= l.endLine; })[0];
        }
        if (!layer) { lookAt('file', line); return; }
        store.select(layer.name);
        var at = line - layer.line + 1, held = heldText(layer.name);
        if (held !== null) { at = code.followLine(drafts[layer.name].base, held, at) || verdictOf(layer).line || 1; }
        lookAt('layer', at);
    };

    function showDraft(name) {
        store.select(name);
        var layer = store.layer(name);
        lookAt('layer', layer && heldText(name) !== null ? verdictOf(layer).line : 0);
    }

    // ---- bring the page in line with the store
    function sync(change) {
        var doc = store.state.doc;
        if (doc) { chooseTab(change || {}); }
        head.hidden = !doc;
        emptyNote.hidden = !!doc;
        TABS.forEach(function (id) { panes[id].hidden = !doc || id !== shown; });
        if (!doc) { return; }
        var layerTab = tabButton('layer');
        layerTab.disabled = !canShowLayer();
        layerTab.title = layerTab.disabled ? SM.t('code.noLayer') : '';
        if (tabs.value() !== shown) { tabs.select(shown); }
        copyBtn.hidden = shown !== 'layer' && shown !== 'file';
        tellWhenResting();
        var list = listChecks();
        if (shown === 'layer') { syncLayer(list); }
        else if (shown === 'file') { syncFile(list); }
        else if (shown === 'entry') { syncEntry(); }
        else { syncChecks(list); }
        syncBadges(list);
    }

    function onDoc(change) {
        var d = store.state.doc;
        // "Save as new" opens a copy of what is on screen. To the person that is
        // still the same animation, so what was half typed stays.
        var another = change.opened && !(d.origin.kind === 'copy' && d.text === seen.text);
        seen = { doc: d, text: d.text };
        if (another || change.undo) { drafts = Object.create(null); }
        if (another) {
            view = null;
            fileText = null;
            lastPicked = null;
            names = [];
            windowsLines = /\r\n/.test(d.text);
        }
        followLayers(change);
        sync(change);
    }

    // The stage tells about errors in the middle of a 'doc' event, before this
    // panel heard of the change. Then the 'doc' event does the work.
    function onNews() {
        var d = store.state.doc;
        if (!d || (seen.doc === d && seen.text === d.text)) { sync(); }
    }

    // ---- the buttons at the right
    function copyText(text) {
        // for browsers that keep the clipboard shut on a page opened by double click
        function byHand() {
            var back = document.activeElement, ok = false;
            var box = el('textarea', { class: 'sm-code-copybox', 'aria-hidden': 'true', tabindex: '-1' });
            box.value = text;
            document.body.appendChild(box);
            box.select();
            try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
            document.body.removeChild(box);
            if (back && back.focus) { back.focus(); }
            if (!ok) { throw new Error('copy'); }
        }
        var clip = root.navigator && root.navigator.clipboard;
        var done = clip && clip.writeText ? clip.writeText(text).catch(byHand) : Promise.resolve().then(byHand);
        return done.then(function () {
            ui.toast(SM.t('code.copied'), 'good');
        }, function () {
            ui.toast(SM.t('code.copyFailed'), 'warning');
        });
    }

    function tidy() {
        var d = store.state.doc, text = d.text, animation = d.animation;
        if (!actions.settle()) { return; }
        var changed = d.text !== text || !util.deepEqual(d.animation, animation);
        ui.toast(SM.t(changed ? 'code.tidyDone' : 'code.tidyNothing'), changed ? 'good' : 'info');
    }

    // ---- building the pane
    function pane(id, children) {
        panes[id] = el('div', {
            class: 'sm-code-pane', id: 'sm-code-pane-' + id, role: 'tabpanel', 'aria-labelledby': 'sm-code-tab-' + id
        }, children);
        host.appendChild(panes[id]);
    }

    code.mount = function (node) {
        host = node;
        tabs = ui.tabs({
            tabs: [
                { id: 'layer', label: SM.t('code.tabLayer') },
                { id: 'file', label: SM.t('code.tabFile') },
                { id: 'entry', label: SM.t('code.tabEntry') },
                { id: 'checks', label: SM.t('code.tabChecks') }
            ],
            value: shown,
            onSelect: function (id) {
                if (id === 'layer' || id === 'file') { home = id; }
                code.show(id);
            }
        });
        tabs.setAttribute('aria-label', SM.t('code.tabs'));
        TABS.forEach(function (id) {
            tabButton(id).id = 'sm-code-tab-' + id;
            tabButton(id).setAttribute('aria-controls', 'sm-code-pane-' + id);
        });
        copyBtn = ui.button({
            icon: 'copy', label: SM.t('code.copy'), title: SM.t('code.copyHint'), small: true, kind: 'ghost',
            onclick: function () { copyText(editors[shown].getValue()); }
        });
        head = el('div', { class: 'sm-code-head' }, [
            tabs,
            el('div', { class: 'sm-code-tools' }, [
                copyBtn,
                ui.button({ icon: 'check', label: SM.t('code.tidy'), title: SM.t('code.tidyHint'), small: true, kind: 'ghost', onclick: tidy })
            ])
        ]);
        host.appendChild(head);

        strip.name = el('b');
        strip.note = el('span', { class: 'sm-code-cut' });
        strip.says = el('span', { class: 'sm-code-cut sm-code-quiet' });
        strip.calm = el('div', { class: 'sm-code-strip' }, [strip.name, strip.note, strip.says]);
        strip.why = el('span', { class: 'sm-code-cut sm-code-quiet sm-code-why' });
        strip.whyLine = el('button', {
            type: 'button', class: 'sm-code-link', title: SM.t('code.lineHint'),
            onclick: function () { editors.layer.focus(); editors.layer.reveal(strip.at); }
        });
        strip.hold = el('div', { class: 'sm-code-strip sm-code-strip-hold', hidden: true }, [
            ui.icon('warning'),
            el('span', { class: 'sm-code-cut', text: SM.t('code.hold') }),
            ui.button({
                label: SM.t('code.goBack'), title: SM.t('code.goBackHint'), small: true,
                onclick: function () {
                    var d = drafts[view.name];
                    if (d) { d.at = -1; d.time = 0; }
                    sync();
                    editors.layer.focus();
                }
            }),
            strip.why, strip.whyLine
        ]);
        // the same words for people who listen to the page. It has to be there
        // before the words are, or nobody hears them.
        strip.heard = el('span', { class: 'sm-code-heard', role: 'status' });
        editorHosts.layer = el('div', { class: 'sm-code-editor' });
        pane('layer', [strip.calm, strip.hold, strip.heard, editorHosts.layer]);

        fileNote = el('span', { class: 'sm-code-cut' });
        fileStrip = el('div', { class: 'sm-code-strip' }, [ui.icon('warning'), fileNote]);
        editorHosts.file = el('div', { class: 'sm-code-editor' });
        pane('file', [fileStrip, editorHosts.file]);

        entryNote = el('span', { class: 'sm-code-cut' });
        entryBox = el('pre', { class: 'sm-code-entry', tabindex: '0', 'aria-label': SM.t('code.tabEntry') });
        pane('entry', [
            el('div', { class: 'sm-code-strip' }, [
                entryNote,
                ui.button({
                    icon: 'copy', label: SM.t('code.copyEntry'), small: true,
                    onclick: function () { copyText(entryBox.textContent); }
                })
            ]),
            entryBox
        ]);

        checks.good = el('p', { class: 'sm-code-good' }, [ui.icon('check'), el('span', { text: SM.t('code.allGood') })]);
        checks.list = el('ul', { class: 'sm-code-list' });
        pane('checks', [checks.good, checks.list]);

        emptyNote = el('p', { class: 'sm-empty sm-code-nothing', text: SM.t('code.nothing') });
        host.appendChild(emptyNote);

        store.on('doc', onDoc);
        store.on('open', function () { if (!store.state.doc) { sync(); } });
        store.on('selection', onNews);
        store.on('compile', onNews);
        store.on('lints', onNews);
        store.on('showError', function (err) {
            if (!store.state.doc) { return; }
            if (err && err.line) { code.goTo(err.line); } else { code.show('checks'); }
            if (host.scrollIntoView) { host.scrollIntoView({ block: 'nearest' }); }
        });
        sync();
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.ui.code; }
})(typeof window !== 'undefined' ? window : globalThis);
