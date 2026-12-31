// Shader maker, the left column: the layers of the animation with the one in
// front on top, the background colour under them, and the dialog that adds a
// layer.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui;
    var store = SM.store;
    var actions = SM.actions;

    SM.strings.add('en', {
        'layers.title': 'Layers',
        'layers.list': 'Layers, the top one is in front',
        'layers.order': 'The top one is in front. Drag a row to change the order.',
        'layers.keys': 'Up and down pick a layer. Alt with up or down moves it. Space switches it off and on. F2 renames it. Enter opens its menu. Delete removes it.',
        'layers.nothing': 'Nothing is open yet.',
        'layers.empty': 'No layers yet. Add a shape or a pattern to start.',

        'layers.switchOff': 'Switch {name} off',
        'layers.switchOn': 'Switch {name} on',
        'layers.isOff': 'switched off',
        'layers.nameHint': '{name}. Double click to rename.',
        'layers.handWritten': 'hand written',
        'layers.handWrittenHint': 'The code of this layer was written by hand, so the tool leaves it alone.',
        'layers.more': 'Rename, copy, move or remove {name}',

        'layers.rename': 'Rename',
        'layers.renameKey': 'Key: F2',
        'layers.renameLabel': 'New name for {name}',
        'layers.duplicate': 'Duplicate',
        'layers.forward': 'Bring forward',
        'layers.forwardKey': 'Key: Alt and up',
        'layers.back': 'Send back',
        'layers.backKey': 'Key: Alt and down',
        'layers.remove': 'Remove',
        'layers.removeKey': 'Key: Delete',
        'layers.removed': 'Removed {name}. Undo brings it back.',

        'layers.nameEmpty': 'A layer needs a name.',
        'layers.nameLetters': 'Use plain letters, numbers and spaces, and start with a letter.',
        'layers.nameTaken': 'There is already a layer called {name}. Pick another name.',
        'layers.nameReserved': 'The tool keeps the name {name} for itself. Pick another name.',

        'layers.background': 'Background',
        'layers.backgroundNote': 'behind everything',
        'layers.backgroundLabel': 'Background colour',

        'layers.byHand': 'This animation was written by hand, so it has no layers. You can still play it, move its sliders and edit its code.',
        'layers.startNew': 'Start a new one with layers',
        'layers.lostTitle': 'The layers went missing',
        'layers.lost': 'This animation was made with layers, but its code changed and the tool can not find them any more:',
        'layers.oddTitle': 'Something in the code looks off',
        'layers.fixUndo': 'Undo takes the last change back. You can also fix it in the code view, under "Whole file".',
        'layers.fixCode': 'You can fix it in the code view, under "Whole file".',
        'layers.undo': 'Undo',

        'layers.add': 'Add a layer',
        'layers.addHint': 'Add a shape, a pattern or an effect',
        'layers.pick': 'Click one to put it in front of the others. You can change everything about it later.',
        'layers.shapes': 'Shapes',
        'layers.patterns': 'Patterns that move',
        'layers.effects': 'Effects',
        'layers.own': 'Write your own'
    });

    var layers = ui.layers = {};

    // the shared icons have no pencil, ui.icon takes a path as well
    var PENCIL = 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3';

    // what a layer name may look like in the file, and the names the file keeps for its own parts
    var NAME = /^[A-Za-z][A-Za-z0-9 ]*$/;
    var RESERVED = ['inputs from the suit', 'suit sliders', 'kit', 'signals', 'background', 'finish'];

    // the groups of the "add a layer" dialog, in order
    var GROUPS = [
        { family: 'shape', title: 'layers.shapes' },
        { family: 'pattern', title: 'layers.patterns' },
        { family: 'effect', title: 'layers.effects' },
        { family: 'code', title: 'layers.own' }
    ];

    var DRAG_START = 5;         // pixels a press has to travel before it is a drag
    var SCROLL_EDGE = 24;       // a row held this close to an end of the list scrolls it

    var addBtn, say, list, drop, ground, groundInput, order;
    var rows = [];              // what the list shows, top row (in front) first
    var shown = null;           // what the column was last built from
    var rowCount = 0;           // for ids that are never used twice
    var renaming = null;        // {row, input} while a name is being typed
    var drag = null;            // the press or the drag that is going on
    var skipClick = false;      // the click that ends a drag is not a click
    var wasWhole = false;       // the open file had no problem at some point, so undo leads back there
    var groundNext = null;      // newest colour from the picker, not in the file yet

    // ---- finding rows
    function placeOf(name) {
        for (var i = 0; i < rows.length; i++) { if (rows[i].name === name) { return i; } }
        return -1;
    }

    function rowAt(node) {
        for (var i = 0; i < rows.length; i++) { if (rows[i].node.contains(node)) { return rows[i]; } }
        return null;
    }

    function onControl(node) { return !!node.closest('button, input'); }

    function focusList() { list.focus({ preventScroll: true }); }

    // Scrolls the selected row into sight. The page itself only follows while the
    // person is in the list, or it would jump away from what they are looking at.
    function reveal() {
        var row = rows[placeOf(store.state.selection)];
        if (!row) { return; }
        if (document.activeElement === list) { row.node.scrollIntoView({ block: 'nearest' }); return; }
        var box = list.getBoundingClientRect();
        var r = row.node.getBoundingClientRect();
        if (r.top < box.top) { list.scrollTop -= box.top - r.top; }
        else if (r.bottom > box.bottom) { list.scrollTop += r.bottom - box.bottom; }
    }

    // ---- what a person can do with a layer
    function switchLayer(name) {
        var row = rows[placeOf(name)];
        if (row) { actions.setOff(name, !row.off); }
    }

    // place counts from the top of the list (in front), the file counts from the back
    function moveTo(name, place) {
        if (place < 0 || place >= rows.length) { return; }
        actions.moveLayer(name, rows.length - 1 - place);
        reveal();
    }

    function removeLayer(name) {
        var place = placeOf(name);
        var neighbour = rows[place + 1] || rows[place - 1];
        var wasSelected = store.state.selection === name;
        if (!actions.removeLayer(name)) { return; }
        // stay at the same spot of the list, by itself the selection jumps to the top
        if (wasSelected && neighbour) { store.select(neighbour.name); }
        ui.toast(SM.t('layers.removed', { name: name }));
    }

    function openMenu(name) {
        store.select(name);
        reveal();
        var place = placeOf(name);
        var row = rows[place];
        if (!row) { return; }
        ui.menu(row.more, [
            { label: SM.t('layers.rename'), icon: PENCIL, hint: SM.t('layers.renameKey'), onclick: function () { startRename(name); } },
            { label: SM.t('layers.duplicate'), icon: 'copy', onclick: function () { actions.duplicateLayer(name); } },
            'line',
            {
                label: SM.t('layers.forward'), icon: 'up', hint: SM.t('layers.forwardKey'), disabled: place === 0,
                onclick: function () { moveTo(name, placeOf(name) - 1); }
            },
            {
                label: SM.t('layers.back'), icon: 'down', hint: SM.t('layers.backKey'), disabled: place === rows.length - 1,
                onclick: function () { moveTo(name, placeOf(name) + 1); }
            },
            'line',
            { label: SM.t('layers.remove'), icon: 'trash', danger: true, hint: SM.t('layers.removeKey'), onclick: function () { removeLayer(name); } }
        ]);
    }

    // ---- rename in place
    // Says why a name can't be used, or null when it can.
    function nameProblem(name, oldName) {
        var low = name.toLowerCase();
        if (!name) { return SM.t('layers.nameEmpty'); }
        if (!NAME.test(name)) { return SM.t('layers.nameLetters'); }
        if (RESERVED.indexOf(low) >= 0) { return SM.t('layers.nameReserved', { name: name }); }
        var taken = rows.some(function (row) { return row.name !== oldName && row.name.toLowerCase() === low; });
        return taken ? SM.t('layers.nameTaken', { name: name }) : null;
    }

    function startRename(name) {
        endRename(false, true);
        store.select(name);
        reveal();
        var row = rows[placeOf(name)];
        if (!row) { return; }
        var input = el('input', {
            type: 'text', class: 'sm-text sm-layer-rename', maxlength: 40, spellcheck: 'false', autocomplete: 'off',
            'aria-label': SM.t('layers.renameLabel', { name: name })
        });
        input.value = name;
        input.addEventListener('keydown', function (e) {
            if (e.isComposing) { return; }
            if (e.key === 'Enter') {
                e.preventDefault();
                endRename(true);
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                endRename(false);
            }
        });
        input.addEventListener('blur', function () {
            // still the active element: the whole window lost the focus, keep typing later
            if (document.activeElement !== input) { endRename(true, true); }
        });
        renaming = { row: row, input: input };
        row.nameNode.hidden = true;
        row.nameNode.parentNode.insertBefore(input, row.nameNode);
        input.focus();
        input.select();
    }

    // keep: take what was typed, else drop it. leaving: the person already went on
    // to something else, so a refused name is dropped and the focus is left alone.
    function endRename(keep, leaving) {
        if (!renaming) { return; }
        var row = renaming.row, input = renaming.input;
        var name = input.value.replace(/\s+/g, ' ').trim();
        var changed = keep && name !== row.name;
        var problem = changed ? nameProblem(name, row.name) : null;
        if (problem) {
            ui.toast(problem, 'warning');
            if (!leaving) { return; }       // the box stays open for another try
        }
        renaming = null;                    // first, because taking the box away blurs it
        input.parentNode.removeChild(input);
        row.nameNode.hidden = false;
        if (!leaving) { focusList(); }
        if (changed && !problem) { actions.renameLayer(row.name, name, row.note); }
    }

    // ---- drag a row to another place
    function onPointerDown(e) {
        if (renaming && e.target !== renaming.input) { endRename(true, true); }
        var row = rowAt(e.target);
        if (!row || rows.length < 2 || e.button !== 0 || e.isPrimary === false || onControl(e.target)) { return; }
        endDrag();
        drag = { name: row.name, node: row.node, id: e.pointerId, fromX: e.clientX, fromY: e.clientY, y: e.clientY, live: false, cancelled: false, to: -1 };
        document.addEventListener('pointermove', onPointerMove);
        document.addEventListener('pointerup', onPointerUp);
        document.addEventListener('pointercancel', onPointerCancel);
        document.addEventListener('keydown', onDragKey, true);
    }

    function onPointerMove(e) {
        if (!drag || e.pointerId !== drag.id || drag.cancelled) { return; }
        if (e.pointerType === 'mouse' && e.buttons === 0) { endDrag(); return; }    // let go outside of the page
        drag.y = e.clientY;
        if (!drag.live) {
            if (Math.hypot(e.clientX - drag.fromX, e.clientY - drag.fromY) < DRAG_START) { return; }
            drag.live = true;
            drag.node.classList.add('sm-layer-dragging');
            try { drag.node.setPointerCapture(drag.id); } catch (err) { /* older browsers */ }
            scrollNearEdge(drag);
        }
        showDrop();
    }

    // The line shows where the row would land. No line means it stays where it is.
    function showDrop() {
        var from = placeOf(drag.name);
        var gap = rows.length;              // the gap under the pointer, 0 is above the top row
        for (var i = 0; i < rows.length; i++) {
            var r = rows[i].node.getBoundingClientRect();
            if (drag.y < r.top + r.height / 2) { gap = i; break; }
        }
        var stays = gap === from || gap === from + 1;
        drag.to = stays ? -1 : (gap > from ? gap - 1 : gap);
        drop.hidden = stays;
        if (stays) { return; }
        var edge = gap < rows.length
            ? rows[gap].node.getBoundingClientRect().top - 1
            : rows[gap - 1].node.getBoundingClientRect().bottom + 1;
        drop.style.top = (edge - list.getBoundingClientRect().top + list.scrollTop) + 'px';
    }

    function scrollNearEdge(mine) {
        if (drag !== mine || !mine.live) { return; }
        var box = list.getBoundingClientRect();
        if (mine.y < box.top + SCROLL_EDGE) { list.scrollTop -= 6; }
        else if (mine.y > box.bottom - SCROLL_EDGE) { list.scrollTop += 6; }
        root.requestAnimationFrame(function () { scrollNearEdge(mine); });
    }

    function onPointerUp(e) {
        if (!drag || e.pointerId !== drag.id) { return; }
        var was = drag;
        endDrag();
        if (!was.live && !was.cancelled) { return; }
        // the browser sends a click right after this, it belongs to the drag
        skipClick = true;
        setTimeout(function () { skipClick = false; }, 0);
        if (was.to >= 0) { moveTo(was.name, was.to); }
    }

    function onPointerCancel(e) {
        if (drag && e.pointerId === drag.id) { endDrag(); }
    }

    // Escape puts the row back. The button is still down, so wait for its release.
    function onDragKey(e) {
        if (e.key !== 'Escape' || !drag || !drag.live) { return; }
        e.preventDefault();
        e.stopPropagation();
        drag.live = false;
        drag.cancelled = true;
        drag.to = -1;
        hideDrag();
    }

    function hideDrag() {
        drag.node.classList.remove('sm-layer-dragging');
        drop.hidden = true;
    }

    function endDrag() {
        if (!drag) { return; }
        hideDrag();
        try { drag.node.releasePointerCapture(drag.id); } catch (e) { /* already gone */ }
        drag = null;
        document.removeEventListener('pointermove', onPointerMove);
        document.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('pointercancel', onPointerCancel);
        document.removeEventListener('keydown', onDragKey, true);
    }

    // ---- the mouse and the keys on the list
    // The keys work on the list itself, so a press anywhere in it brings the focus there.
    function onMouseDown(e) {
        if (e.target === list || (renaming && e.target === renaming.input)) { return; }
        e.preventDefault();
        focusList();
    }

    function onClick(e) {
        if (skipClick || onControl(e.target)) { return; }
        var row = rowAt(e.target);
        if (row) { store.select(row.name); }
    }

    function onDoubleClick(e) {
        var row = rowAt(e.target);
        if (row && row.nameNode.contains(e.target)) { startRename(row.name); }
    }

    // A right click on a row, or the menu key while the focus is on the list.
    function onContextMenu(e) {
        if (renaming && e.target === renaming.input) { return; }
        var row = rowAt(e.target) || rows[placeOf(store.state.selection)];
        if (!row) { return; }
        e.preventDefault();
        endDrag();
        openMenu(row.name);
    }

    function onKeyDown(e) {
        if (e.target !== list || e.ctrlKey || e.metaKey) { return; }
        var arrow = e.key === 'ArrowUp' ? -1 : (e.key === 'ArrowDown' ? 1 : 0);
        if (e.altKey && !arrow) { return; }
        var name = store.state.selection;
        var place = placeOf(name);
        if (place < 0) { return; }
        if (arrow) {
            if (e.altKey) { moveTo(name, place + arrow); } else { pick(place + arrow); }
        } else if (e.key === 'Home') {
            pick(0);
        } else if (e.key === 'End') {
            pick(rows.length - 1);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
            if (!e.repeat) { removeLayer(name); }       // a key held down must not empty the list
        } else if (e.key === ' ') {
            if (!e.repeat) { switchLayer(name); }
        } else if (e.key === 'F2') {
            startRename(name);
        } else if (e.key === 'Enter') {
            if (!e.repeat) { openMenu(name); }
        } else {
            return;
        }
        e.preventDefault();
    }

    function pick(place) {
        if (rows[place]) { store.select(rows[place].name); }
    }

    // ---- building the rows
    function rowSig(layer) {
        return JSON.stringify([layer.name, layer.note, layer.kind, layer.managed, layer.off]);
    }

    function buildRow(layer, sig) {
        var name = layer.name;
        var kind = SM.blocks.kinds[layer.kind];
        var note = layer.note || kind.label;
        var eye = ui.button({
            icon: layer.off ? 'eyeOff' : 'eye', kind: 'ghost', small: true,
            title: SM.t(layer.off ? 'layers.switchOn' : 'layers.switchOff', { name: name }),
            onclick: function () { switchLayer(name); }
        });
        var more = ui.button({
            icon: 'more', kind: 'ghost', small: true, title: SM.t('layers.more', { name: name }),
            onclick: function () { openMenu(name); }
        });
        // the list is one tab stop, its keys do the same as these two
        eye.tabIndex = -1;
        more.tabIndex = -1;
        more.classList.add('sm-layer-more');
        more.setAttribute('aria-haspopup', 'menu');
        // a menu that closes gives the focus to its button, the keys are on the list
        more.addEventListener('focus', focusList);

        var nameNode = el('span', { class: 'sm-layer-name', text: name, title: SM.t('layers.nameHint', { name: name }) });
        var node = el('div', {
            class: 'sm-layer' + (layer.off ? ' sm-layer-off' : ''), role: 'option', id: 'sm-layer-row-' + (++rowCount),
            'aria-label': [
                name, note, layer.managed ? '' : SM.t('layers.handWritten'), layer.off ? SM.t('layers.isOff') : ''
            ].filter(Boolean).join(', ')
        }, [
            eye,
            el('div', { class: 'sm-layer-body' }, [
                el('span', { class: 'sm-layer-icon', title: kind.label }, [ui.icon(kind.icon, 'sm-layer-kind')]),
                el('div', { class: 'sm-layer-text' }, [
                    nameNode,
                    el('div', { class: 'sm-layer-under' }, [
                        layer.managed ? null : el('span', {
                            class: 'sm-layer-tag', text: SM.t('layers.handWritten'), title: SM.t('layers.handWrittenHint')
                        }),
                        el('span', { class: 'sm-layer-note', text: note, title: note })
                    ])
                ])
            ]),
            more
        ]);
        return { sig: sig, name: name, note: layer.note, off: layer.off, node: node, nameNode: nameNode, more: more };
    }

    // Rows that did not change keep their element. So the list keeps its scroll,
    // and a press on another row that also ends a rename still gets its click.
    function fillList(fileOrder) {
        var old = {};
        rows.forEach(function (row) { old[row.sig] = row; });
        rows = fileOrder.slice().reverse().map(function (layer) {
            var sig = rowSig(layer);
            return old[sig] || buildRow(layer, sig);
        });
        var next = list.firstChild;
        rows.forEach(function (row) {
            if (row.node === next) { next = next.nextSibling; } else { list.insertBefore(row.node, next); }
        });
        while (next) {
            var after = next.nextSibling;
            if (next !== drop) { list.removeChild(next); }
            next = after;
        }
    }

    function showSelection() {
        list.removeAttribute('aria-activedescendant');
        rows.forEach(function (row) {
            var on = row.name === store.state.selection;
            row.node.classList.toggle('sm-layer-on', on);
            row.node.setAttribute('aria-selected', on ? 'true' : 'false');
            if (on) { list.setAttribute('aria-activedescendant', row.node.id); }
        });
    }

    // ---- what is said when there are no rows, or when the file has a problem
    function hint(key) { return el('p', { class: 'sm-hint', text: SM.t(key) }); }

    function byHandCard() {
        return el('div', { class: 'sm-layers-card' }, [
            el('p', { text: SM.t('layers.byHand') }),
            ui.button({ label: SM.t('layers.startNew'), small: true, onclick: function () { ui.library.showNew(); } })
        ]);
    }

    function undoHelps() { return wasWhole && store.canUndo(); }

    function problemCard(doc) {
        var undo = undoHelps();
        return el('div', { class: 'sm-layers-card sm-layers-card-warn' }, [
            el('h3', { text: SM.t(doc.format === 1 ? 'layers.oddTitle' : 'layers.lostTitle') }),
            doc.format === 1 ? null : el('p', { text: SM.t('layers.lost') }),
            el('ul', {}, doc.problems.map(function (text) { return el('li', { text: text }); })),
            el('p', { text: SM.t(undo ? 'layers.fixUndo' : 'layers.fixCode') }),
            undo ? ui.button({ label: SM.t('layers.undo'), icon: 'undo', small: true, onclick: function () { store.undo(); } }) : null
        ]);
    }

    function fillSay(doc) {
        ui.clear(say);
        if (!doc) { say.appendChild(hint('layers.nothing')); }
        else if (doc.problems.length) { say.appendChild(problemCard(doc)); }
        else if (doc.format !== 1) { say.appendChild(byHandCard()); }
        if (doc && doc.format === 1 && !doc.layers.length) { say.appendChild(hint('layers.empty')); }
        say.hidden = !say.firstChild;
    }

    // ---- keeping the column in step with the document
    // This runs for every step of a slider being dragged anywhere on the page,
    // so nothing is built again unless the rows would really look different.
    function render() {
        var doc = store.parsed();
        if (doc && !doc.problems.length) { wasWhole = true; }
        var sig = doc
            ? JSON.stringify([doc.format, doc.problems, doc.problems.length ? undoHelps() : false, doc.layers.map(rowSig)])
            : '';
        if (sig !== shown) {
            shown = sig;
            build(doc);
        }
        showGround(doc);
    }

    function build(doc) {
        var active = document.activeElement;
        var hadFocus = list.contains(active) || say.contains(active);
        endRename(false, true);
        endDrag();

        var layered = !!doc && doc.format === 1;
        fillList(layered ? doc.layers : []);
        fillSay(doc);
        showSelection();
        list.hidden = !rows.length;
        addBtn.hidden = !layered;
        addBtn.classList.toggle('sm-btn-primary', !rows.length);
        ground.hidden = !layered || !doc.background;
        order.hidden = rows.length < 2;

        // what had the focus may be gone, keep it in this column
        if (!hadFocus) { return; }
        if (rows.length) { focusList(); return; }
        var button = say.querySelector('button') || addBtn;
        if (!button.hidden) { button.focus(); }
    }

    // ---- the background colour
    // The picker sends many steps a second and each one draws the animation from
    // scratch, so only the newest step of a frame goes into the file.
    function onGroundInput() {
        if (groundNext === null) { root.requestAnimationFrame(applyGround); }
        groundNext = groundInput.value;
    }

    function applyGround() {
        if (groundNext === null) { return; }
        var rgb = util.hexToRgb(groundNext);
        groundNext = null;
        actions.setBackground(rgb);
    }

    function showGround(doc) {
        if (groundNext !== null || !doc || !doc.background) { return; }
        var hex = util.rgbToHex(doc.background.rgb);
        if (groundInput.value !== hex) { groundInput.value = hex; }
    }

    // ---- the "add a layer" dialog
    function kindsOf(family) {
        return Object.keys(SM.blocks.kinds).map(function (id) { return SM.blocks.kinds[id]; }).filter(function (kind) {
            var known = GROUPS.some(function (g) { return g.family === kind.family; });
            return (known ? kind.family : 'code') === family;
        });
    }

    function showAdd() {
        var tiles = [];
        var dialog = null;

        function tile(kind) {
            var node = el('button', {
                type: 'button', class: 'sm-layer-tile',
                onclick: function () {
                    if (!actions.addLayer(kind.id)) { return; }     // it failed and said so
                    dialog.close();
                    focusList();
                }
            }, [
                ui.icon(kind.icon, 'sm-layer-kind sm-layer-tile-icon'),
                el('span', { class: 'sm-layer-tile-text' }, [
                    el('span', { class: 'sm-layer-tile-label', text: kind.label }),
                    el('span', { class: 'sm-layer-tile-hint', text: kind.hint })
                ])
            ]);
            tiles.push(node);
            return node;
        }

        var groups = el('div', { class: 'sm-layer-groups' }, GROUPS.map(function (g) {
            var kinds = kindsOf(g.family);
            return kinds.length ? el('section', { class: 'sm-layer-group sm-layer-group-' + g.family }, [
                el('h3', { class: 'sm-layer-group-title', text: SM.t(g.title) }),
                el('div', { class: 'sm-layer-tiles' }, kinds.map(tile))
            ]) : null;
        }));
        groups.addEventListener('keydown', function (e) {
            var to = tileFrom(tiles, tiles.indexOf(document.activeElement), e.key);
            if (to === undefined) { return; }
            e.preventDefault();
            if (to) { to.focus(); }
        });

        dialog = ui.dialog({ title: SM.t('layers.add'), wide: true, body: el('div', {}, [hint('layers.pick'), groups]) });
        if (tiles[0]) { tiles[0].focus(); }
    }
    layers.showAdd = showAdd;

    // The arrow keys walk over the tiles the way they sit on the screen. Gives the
    // tile to go to, null at an edge, undefined when it is not an arrow key.
    function tileFrom(tiles, at, key) {
        if (at < 0) { return undefined; }
        if (key === 'ArrowRight') { return tiles[at + 1] || null; }
        if (key === 'ArrowLeft') { return tiles[at - 1] || null; }
        if (key !== 'ArrowUp' && key !== 'ArrowDown') { return undefined; }
        var way = key === 'ArrowDown' ? 1 : -1;
        var from = tiles[at].getBoundingClientRect();
        var best = null, bestFar = Infinity;
        tiles.forEach(function (tile) {
            var r = tile.getBoundingClientRect();
            var down = (r.top - from.top) * way;
            if (down < 1) { return; }
            // the nearest line of tiles first, then the nearest tile on it
            var far = down * 1000 + Math.abs(r.left - from.left);
            if (far < bestFar) { best = tile; bestFar = far; }
        });
        return best;
    }

    // ---- building the column
    layers.mount = function (host) {
        addBtn = ui.button({
            label: SM.t('layers.add'), icon: 'plus', small: true, title: SM.t('layers.addHint'), onclick: showAdd
        });
        var section = ui.section({ title: SM.t('layers.title'), actions: [addBtn], class: 'sm-layers' });

        say = el('div', { class: 'sm-layers-say' });

        drop = el('div', { class: 'sm-layers-drop', hidden: true, 'aria-hidden': 'true' });
        list = el('div', {
            class: 'sm-layers-list', role: 'listbox', tabindex: 0,
            'aria-label': SM.t('layers.list'), 'aria-describedby': 'sm-layers-keys'
        }, [drop]);
        list.addEventListener('mousedown', onMouseDown);
        list.addEventListener('click', onClick);
        list.addEventListener('dblclick', onDoubleClick);
        list.addEventListener('contextmenu', onContextMenu);
        list.addEventListener('pointerdown', onPointerDown);
        list.addEventListener('keydown', onKeyDown);
        list.addEventListener('scroll', function () { if (drag && drag.live) { showDrop(); } });

        groundInput = el('input', { type: 'color', class: 'sm-colour', 'aria-label': SM.t('layers.backgroundLabel') });
        groundInput.addEventListener('input', onGroundInput);
        groundInput.addEventListener('change', function () { applyGround(); store.breakUndo(); });
        ground = el('label', { class: 'sm-layer-ground' }, [
            el('span', { class: 'sm-layer-icon' }, [ui.icon('palette')]),
            el('span', { class: 'sm-layer-text' }, [
                el('span', { class: 'sm-layer-name', text: SM.t('layers.background') }),
                el('span', { class: 'sm-layer-note', text: SM.t('layers.backgroundNote') })
            ]),
            groundInput
        ]);

        order = el('p', { class: 'sm-hint sm-layers-order', text: SM.t('layers.order'), title: SM.t('layers.keys') });

        [
            say, list, ground, order,
            el('p', { id: 'sm-layers-keys', hidden: true, text: SM.t('layers.keys') })
        ].forEach(function (node) { section.body.appendChild(node); });
        host.appendChild(section.el);

        store.on('doc', render);
        store.on('selection', function () { showSelection(); reveal(); });
        store.on('open', function () {
            shown = null;           // something else is open now, start clean
            wasWhole = false;
            groundNext = null;
            render();
        });
        render();
    };
})(typeof window !== 'undefined' ? window : globalThis);
