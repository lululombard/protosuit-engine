// Shader maker, the right column: everything that can be tuned. First the layer
// picked on the left, then the suit sliders, then the animation itself.
//
// A slider that is dragged changes the document many times a second. So on every
// change the panel works out what should be on the page as a list of plain rows,
// and rowList (the one place that decides it) compares them with what is there.
// Same shape and other numbers: the numbers are pushed into the widgets. Another
// shape: that one row is built again. A row that did not change keeps its
// element, which is what keeps the drag, the focus and the scroll position alive.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui;
    var store = SM.store;
    var actions = SM.actions;

    SM.strings.add('en', {
        'inspector.nothing': 'Nothing is open yet. The sliders of your animation show up here.',

        // the layer
        'inspector.layer': 'Layer',
        'inspector.noLayer': 'No layers yet. Add one and its sliders show up here.',
        'inspector.pickLayer': 'Click a layer to change it here.',
        'inspector.byHandFile': 'This animation was written by hand, so it has no layers. Everything it lets you change is in the suit sliders below.',
        'inspector.byHandBare': 'This animation was written by hand, so it has no layers. Its code is under the fins.',
        'inspector.brokenFile': 'The layers of this file can\'t be read right now. The list of layers says what is wrong.',
        'inspector.off': 'This layer is switched off, so the fins don\'t show it.',
        'inspector.switchOn': 'Switch it on',
        'inspector.handWritten': 'hand written',
        'inspector.byHand': 'You changed this layer\'s code by hand, so the tool leaves it alone. Its named numbers are still sliders.',
        'inspector.ownCode': 'This layer is your own code. The named numbers at its top are sliders here.',
        'inspector.reset': 'Back to the tool\'s version',
        'inspector.resetTitle': 'Back to the tool\'s version?',
        'inspector.resetBody': 'The changes you made by hand in the code of "{name}" go away. Undo brings them back.',
        'inspector.resetOk': 'Go back',

        // its options
        'inspector.drawnAs': 'How it is drawn',
        'inspector.litBy': 'What lights the cells',
        'inspector.blend': 'How it lands on the picture',
        'inspector.blendAdd': 'Adds light',
        'inspector.blendAddHint': 'It shines on top of what is below, like a lamp.',
        'inspector.blendOver': 'Paints over',
        'inspector.blendOverHint': 'It hides what is below, like paint.',
        'inspector.blendCut': 'Cuts a hole',
        'inspector.blendCutHint': 'It turns what is below black.',
        'inspector.cantCombine': 'These options don\'t work together, so nothing was changed.',

        // its numbers
        'inspector.degrees': '{label} (°)',
        'inspector.degreesHint': 'In degrees: 90 is a quarter turn, 360 is all the way around.',
        'inspector.leftRight': 'left / right',
        'inspector.downUp': 'down / up',
        'inspector.dragIt': 'or drag it on the left fin',
        'inspector.leftFin': 'left fin',
        'inspector.rightFin': 'right fin',
        'inspector.follow': 'follow',
        'inspector.followHint': 'Make it move by itself: with the sound, with the beat, when booped',
        'inspector.unfollow': 'Stop following: {what}',

        // from a number to a suit slider and back
        'inspector.link': 'Make it a suit slider',
        'inspector.linkPerFin': 'Make it a suit slider, one value per fin',
        'inspector.useMain': 'Use the suit\'s main colour',
        'inspector.useAccent': 'Use the suit\'s accent colour',
        'inspector.share': 'Use the slider "{name}"',
        'inspector.shareHint': 'One suit slider then moves both',
        'inspector.unlink': 'Back to a number of this layer',
        'inspector.unlinkColour': 'Back to a colour of this layer',
        'inspector.showSuit': 'Show it in the suit sliders',
        'inspector.linked': 'This is the suit slider "{name}". Everything that uses it changes with it.',
        'inspector.linkLost': 'its suit slider is missing, see "Checks"',
        'inspector.nowSuit': '"{name}" is a suit slider now, it moved to the list below.',

        // the suit sliders
        'inspector.suit': 'Suit sliders',
        'inspector.suitHint': 'These are saved in config.yaml. They show up in the suit\'s web page and can change while the animation runs.',
        'inspector.suitNone': 'No suit sliders yet. Use the link button next to a number to make one.',
        'inspector.suitNoneByHand': 'This animation has no suit sliders.',
        'inspector.realName': 'In the code: {name}',
        'inspector.aboutBpm': 'Beats per minute, for everything that follows the beat. During a show the tempo of the song takes over.',
        'inspector.aboutReact': 'How strongly everything that follows the sound moves.',
        'inspector.inTurns': 'Counted in turns: 0.25 is a quarter turn, 1 is all the way around.',
        'inspector.unused': 'does nothing',
        'inspector.unusedHint': 'The code never reads this suit slider. You can remove it.',
        'inspector.options': 'Range and options of {name}',
        'inspector.lowest': 'Lowest',
        'inspector.highest': 'Highest',
        'inspector.step': 'Step',
        'inspector.noEnds': 'Without a lowest and a highest the suit\'s web page shows no slider for it.',
        'inspector.notOnPage': 'The suit\'s web page can\'t show this one. It keeps the value you save here.',
        'inspector.endsNumber': 'That has to be a number.',
        'inspector.endsOrder': 'The lowest has to be under the highest.',
        'inspector.endsStep': 'The step has to be more than 0.',
        'inspector.perFin': 'One value per fin',
        'inspector.perFinHint': 'The two fins can then look different. The suit has to draw both, which is twice the work.',
        'inspector.rainbowColour': 'Runs through the rainbow while booped',
        'inspector.rainbowNumber': 'Jumps to its highest while booped',
        'inspector.suitColour': 'Follows the suit colour',
        'inspector.suitColourNo': 'No',
        'inspector.suitColourMain': 'Main colour',
        'inspector.suitColourAccent': 'Accent colour',
        'inspector.remove': 'Remove',
        'inspector.removed': 'Removed {name}. Undo brings it back.',
        'inspector.usedByLayers': 'Can\'t be removed yet, it is used by: {layers}',
        'inspector.usedByBeat': 'Can\'t be removed yet, something follows the beat.',
        'inspector.usedBySound': 'Can\'t be removed yet, something follows the sound.',
        'inspector.usedByRight': 'Can\'t be removed here, the right fin has a shader file of its own that may use it.',
        'inspector.usedByCode': 'Can\'t be removed yet, the code uses it.',

        // the animation
        'inspector.animation': 'This animation',
        'inspector.name': 'Name',
        'inspector.emoji': 'Emoji',
        'inspector.emojiHint': 'Shown next to the name. Windows: the Windows key and the dot. Mac: Control, Command and space.',
        'inspector.id': 'Id',
        'inspector.idHint': 'The name the engine uses, small letters and _ only.',
        'inspector.idLocked': 'The name the engine uses. It is saved under this id, so it stays.',
        'inspector.idTaken': 'Another animation already has the id {id}.',
        'inspector.idKept': '{why} The id stays {id}.',
        'inspector.drawnAt': 'Drawn at',
        'inspector.drawnAtHint': 'Lower it when the animation is too heavy for the Pi. The picture gets a bit softer.',
        'inspector.percent': '{n} %',
        'inspector.pictures': 'Pictures',
        'inspector.videos': 'Pictures and videos',
        'inspector.pickPicture': 'Pick a picture',
        'inspector.pickVideo': 'Pick a video',
        'inspector.fromDisk': 'From this computer...',
        'inspector.badPicture': '{file} can\'t be used here. Pick a picture, png or jpg are the safe ones.',
        'inspector.badVideo': '{file} can\'t be used here. Pick a video, mp4 is the safe one.',
        'inspector.copyFile': '{file} is only in this page for now. The suit reads it from {folder}, so put a copy there too.'
    });

    var inspector = ui.inspector = {};

    var host = null;            // the column itself, it scrolls
    var page = {};              // what is always there: the three sections, each with its list of rows
    var shownHead = null;       // what the head of the layer section was last built from
    var opened = 0;             // goes up when another animation is opened
    var openOptions = {};       // the suit sliders whose options are unfolded, by name
    var notColours = {};        // rows of three numbers that turned out not to be a colour, by id
    var fileNames = {};         // 'images' or 'video': the names a picture row offers
    var fileRound = 0;          // goes up when those names are out of date

    // ---- small helpers
    function find(list, key, value) {
        for (var i = 0; i < list.length; i++) { if (list[i][key] === value) { return list[i]; } }
        return null;
    }

    function each(list, fn) { Array.prototype.forEach.call(list, fn); }

    function isNumber(x) { return typeof x === 'number' && isFinite(x); }

    // mainColor -> "main colour"
    function words(name) { return util.camelToWords(name).replace(/\bcolor\b/g, 'colour'); }

    function capital(text) { return text.charAt(0).toUpperCase() + text.slice(1); }

    // Angles are kept in turns (1 is all the way around) and shown in degrees.
    function toDegrees(turns) { return Math.round(turns * 3600) / 10; }
    function toTurns(degrees) { return Math.round(degrees / 360 * 10000) / 10000; }

    // What a control is called for somebody who can't see where it sits.
    function speak(node, text) {
        if (text) { each(node.querySelectorAll('input'), function (input) { input.setAttribute('aria-label', text); }); }
    }

    // ---- the list of rows: the one place that decides what is built again

    // What may change in a row without building it again. All the rest of a row
    // (its label, its buttons, its choices) is its shape. Functions are not compared,
    // cell.tell always calls the ones of the newest row.
    var LIVE = ['value', 'min', 'max', 'step'];

    function shapeOf(row) {
        return JSON.stringify(row, function (key, v) {
            return this === row && LIVE.indexOf(key) >= 0 ? undefined : v;
        });
    }

    // row = {id, type, depth, value, ...what its type needs}, drawn by ROWS[type].
    function rowList(box) {
        var cells = [];         // what is on the page: {row, shape, node, update(row)}

        function build(row, shape) {
            var cell = { row: row, shape: shape };
            var mine = opened;
            // Everything the widgets have to say goes through here. Some browsers end a
            // half typed number when its box is taken away, and then the number of an
            // animation that was closed must not land in the one that is open now.
            cell.tell = function (what, a, b) {
                if (mine !== opened) { return; }
                if (what !== 'onInput') { store.breakUndo(); }      // a click is an undo step of its own
                cell.telling = true;
                try { cell.row[what](a, b); } finally { cell.telling = false; }
            };
            var made = ROWS[row.type](cell);
            cell.node = made.node;
            cell.update = made.update || function () { /* nothing in it moves */ };
            if (row.depth) { cell.node.classList.add(row.depth > 1 ? 'sm-insp-deeper' : 'sm-insp-deep'); }
            return cell;
        }

        return {
            sync: function (rows) {
                var mark = focusMark(cells);
                var before = {};
                cells.forEach(function (cell) { before[cell.row.id] = cell; });
                var next = rows.map(function (row) {
                    var shape = shapeOf(row);
                    var cell = before[row.id];
                    if (!cell || cell.shape !== shape) { return build(row, shape); }
                    cell.row = row;
                    cell.update(row);
                    return cell;
                });
                cells.forEach(function (cell) { if (next.indexOf(cell) < 0) { box.removeChild(cell.node); } });
                // elements that are already in their place are not touched, moving one drops its focus
                var at = box.firstChild;
                next.forEach(function (cell) {
                    if (cell.node === at) { at = at.nextSibling; } else { box.insertBefore(cell.node, at); }
                });
                cells = next;
                keepFocus(mark, cells);
            },
            nodeOf: function (id) {
                var cell = cells.filter(function (c) { return c.row.id === id; })[0];
                return cell ? cell.node : null;
            }
        };
    }

    // ---- keeping the keyboard where it was when its row is built again
    function controlsOf(node) { return Array.prototype.slice.call(node.querySelectorAll('input, select, button')); }

    function takesFocus(node) { return !node.disabled && !node.hidden && (node.type !== 'radio' || node.checked); }

    function controlName(node) {
        return node.getAttribute('data-part') || node.tagName + ' ' + (node.getAttribute('type') || '');
    }

    function focusMark(cells) {
        var node = document.activeElement;
        for (var i = 0; node && i < cells.length; i++) {
            if (!cells[i].node.contains(node)) { continue; }
            var name = controlName(node);
            var alike = controlsOf(cells[i].node).filter(function (n) { return controlName(n) === name; });
            return { place: i, id: cells[i].row.id, name: name, nth: alike.indexOf(node) };
        }
        return null;
    }

    function keepFocus(mark, cells) {
        if (!mark) { return; }
        var now = document.activeElement;
        if (now && now !== document.body && document.body.contains(now)) { return; }
        var target = null;
        cells.forEach(function (cell) {
            if (cell.row.id !== mark.id) { return; }
            target = controlsOf(cell.node).filter(function (n) { return controlName(n) === mark.name; })[mark.nth];
            if (target && !takesFocus(target)) { target = null; }
        });
        // that row is gone, or lost that button: the nearest row above takes over, at the
        // top of the list the one that came in its place
        var above = cells.slice(0, mark.place).reverse();
        above.concat(cells.slice(mark.place)).some(function (cell) {
            target = target || controlsOf(cell.node).filter(takesFocus)[0];
            return !!target;
        });
        if (target) { target.focus({ preventScroll: true }); }
    }

    // ---- the rows, one function for each type. It gets the cell (cell.row is always
    // the newest row) and gives {node, update(row)}.
    var ROWS = {};

    // A number. The slider of ui-common, laid out on two lines by our css.
    ROWS.slider = function (cell) {
        var ends = endsFor(null, cell.row);
        var node = ui.slider({
            label: cell.row.label, help: cell.row.help, integer: cell.row.integer,
            min: ends.min, max: ends.max, step: ends.step, value: cell.row.value,
            onInput: function (v) { cell.tell('onInput', v); },
            trailing: toolBox(cell)
        });
        var range = node.querySelector('.sm-range');
        speak(node, cell.row.spoken);
        startsAnUndoStep(node);
        // ui.slider leaves the box alone while somebody is in it. Once they leave, it
        // shows the number as it is now, also when what they typed was no number.
        node.querySelector('.sm-num').addEventListener('blur', function () { node.setValue(cell.row.value); });
        return {
            node: node,
            update: function (row) {
                var was = ends;
                ends = endsFor(was, row);
                if (ends.min !== was.min || ends.max !== was.max || ends.step !== was.step) {
                    node.setRange(ends.min, ends.max, ends.step);
                }
                // It takes no numbers while it is dragged, and a drag that ends where it
                // began never tells it that it is over. What is not our own drag (an undo,
                // a handle on the fin) has to show, so tell it.
                if (!cell.telling && document.activeElement === range) { range.dispatchEvent(new Event('change')); }
                node.setValue(row.value);
            }
        };
    };

    // Where a slider starts and ends. The ends hold still while it is used. A number
    // typed past an end moves that end, and it stays there. Ends that were only
    // guessed from the number (row.guess) would run away from the pointer, so they
    // are kept for as long as the number fits between them.
    function endsFor(was, row) {
        var asked = [row.min, row.max, row.step].join(' ');
        var guessedAgain = was && row.guess && was.value !== row.value && row.value >= was.min && row.value <= was.max;
        var from = was && (was.asked === asked || guessedAgain) ? was : row;
        return {
            asked: asked, value: row.value, step: from.step,
            min: Math.min(from.min, row.value), max: Math.max(from.max, row.value)
        };
    }

    // The slider's own steps are one undo step when they come fast enough. Pressing on
    // it again starts a new one.
    function startsAnUndoStep(node) {
        node.addEventListener('pointerdown', function () { store.breakUndo(); });
    }

    ROWS.colour = function (cell) {
        var node = ui.colour({
            label: cell.row.label, help: cell.row.help, value: cell.row.value,
            onInput: function (rgb) { cell.tell('onInput', rgb); },
            trailing: toolBox(cell)
        });
        var input = node.querySelector('.sm-colour');
        speak(node, cell.row.spoken);
        startsAnUndoStep(node);
        return {
            node: node,
            // Not node.setValue: that one leaves the colour alone while it has the focus,
            // and it still has it after the picker closed. An undo has to show there too.
            update: function (row) {
                var hex = util.rgbToHex(row.value);
                if (input.value === hex) { return; }
                input.value = hex;
                node.querySelector('.sm-colour-hex').textContent = hex;
            }
        };
    };

    // One yes or no.
    ROWS.toggle = function (cell) {
        var node = ui.toggle({
            label: cell.row.label, help: cell.row.help, value: cell.row.value,
            onChange: function (on) { cell.tell('onChange', on); }
        });
        return { node: node, update: function (row) { node.setValue(row.value); } };
    };

    // Several yes or no next to each other. {flags: [{id, label, hint}], value: {id: bool}}
    ROWS.toggles = function (cell) {
        var toggles = {};
        var node = el('div', { class: 'sm-insp-toggles' }, cell.row.flags.map(function (flag) {
            toggles[flag.id] = ui.toggle({
                label: flag.label, help: flag.hint, value: cell.row.value[flag.id],
                onChange: function (on) { cell.tell('onChange', flag.id, on); }
            });
            return toggles[flag.id];
        }));
        return {
            node: node,
            update: function (row) { Object.keys(toggles).forEach(function (id) { toggles[id].setValue(row.value[id]); }); }
        };
    };

    // One of a few, side by side. {title, options: [{value, label, hint}]}
    // Radio buttons underneath, so the arrow keys and screen readers just work.
    var choiceCount = 0;
    ROWS.choice = function (cell) {
        var group = 'sm-insp-choice-' + (++choiceCount);
        var inputs = cell.row.options.map(function (option) {
            var input = el('input', { type: 'radio', name: group, value: option.value });
            input.addEventListener('change', function () { if (input.checked) { cell.tell('onChange', option.value); } });
            return input;
        });
        function put(value) { inputs.forEach(function (input) { input.checked = input.value === value; }); }
        put(cell.row.value);
        return {
            node: el('div', { class: 'sm-insp-choice' }, [
                cell.row.title ? el('div', { class: 'sm-insp-choice-title', text: cell.row.title }) : null,
                el('div', { class: 'sm-insp-choice-bar', role: 'radiogroup', 'aria-label': cell.row.title || null },
                    cell.row.options.map(function (option, i) {
                        return el('label', { title: option.hint || null }, [inputs[i], el('span', { text: option.label })]);
                    }))
            ]),
            update: function (row) { put(row.value); }
        };
    };

    // Only a name with its buttons. The rows under it hold the values.
    ROWS.head = function (cell) {
        return {
            node: el('div', { class: 'sm-row sm-insp-head' }, [
                el('span', { class: 'sm-row-label', title: cell.row.help || null, text: cell.row.label }),
                cell.row.hint ? el('span', { class: 'sm-hint', text: cell.row.hint }) : null
            ].concat(toolBox(cell)))
        };
    };

    // Rows inside a row. They sit in `value`, so they never rebuild the box around them.
    // look: 'pair' is side by side, 'panel' is a framed box
    ROWS.group = function (cell) {
        var box = el('div', { class: 'sm-insp-' + cell.row.look });
        var inner = rowList(box);
        inner.sync(cell.row.value);
        return { node: box, update: function (row) { inner.sync(row.value); } };
    };

    // A sentence, a button, or both. {text, box: framed, button: {label, icon, kind, disabled}, onClick}
    ROWS.note = function (cell) {
        var row = cell.row;
        return {
            node: el('div', { class: row.box ? 'sm-insp-note sm-insp-note-box' : 'sm-insp-note' }, [
                row.text ? el('p', { class: row.box ? null : 'sm-hint', text: row.text }) : null,
                row.button ? ui.button({
                    label: row.button.label, icon: row.button.icon, kind: row.button.kind, small: true,
                    disabled: row.button.disabled, onclick: function () { cell.tell('onClick'); }
                }) : null
            ])
        };
    };

    ROWS.line = function () { return { node: el('div', { class: 'sm-insp-line' }) }; };

    ROWS.title = function (cell) { return { node: el('h3', { class: 'sm-insp-title', text: cell.row.text }) }; };

    // Lowest, highest and step of a suit slider. {value: {min, max, step}}
    ROWS.ends = function (cell) {
        var boxes = {};
        function put(key) { boxes[key].value = isNumber(cell.row.value[key]) ? String(cell.row.value[key]) : ''; }
        var node = el('div', { class: 'sm-insp-ends' }, [
            ['min', 'inspector.lowest'], ['max', 'inspector.highest'], ['step', 'inspector.step']
        ].map(function (part) {
            var key = part[0];
            var input = boxes[key] = el('input', { type: 'number', class: 'sm-num', step: 'any' });
            input.addEventListener('change', function () {
                cell.tell('onChange', key, parseFloat(input.value));
                put(key);       // a number that was refused goes back to what it was
            });
            put(key);
            return el('label', {}, [el('span', { text: SM.t(part[1]) }), input]);
        }));
        return {
            node: node,
            update: function () {
                Object.keys(boxes).forEach(function (key) { if (document.activeElement !== boxes[key]) { put(key); } });
            }
        };
    };

    function withHint(node, hint) {
        return hint ? el('div', { class: 'sm-insp-field' }, [node, el('p', { class: 'sm-hint', text: hint })]) : node;
    }

    // A line of text. It goes into the document while it is typed.
    ROWS.text = function (cell) {
        var row = cell.row;
        var field = ui.text({
            label: row.label, help: row.help, value: row.value,
            onInput: function (text) { if (text.trim() || cell.row.mayBeEmpty) { cell.tell('onInput', text.trim()); } },
            onChange: function () { field.input.value = cell.row.value; }
        });
        if (row.short) { field.classList.add('sm-insp-short'); }
        return { node: withHint(field, row.hint), update: function (next) { field.setValue(next.value); } };
    };

    // The id. Only taken over when it is a good one, and it says why when it is not.
    // {locked, check(id) -> null or why not, onChange(id)}
    ROWS.id = function (cell) {
        var row = cell.row;
        if (row.locked) {
            var fixed = el('span', { class: 'sm-mono sm-insp-fixed', text: row.value });
            return {
                node: withHint(el('div', { class: 'sm-row sm-row-text' }, [el('span', { class: 'sm-row-label', text: row.label }), fixed]), row.hint),
                update: function (next) { fixed.textContent = next.value; }
            };
        }
        var problem = el('p', { class: 'sm-insp-problem', role: 'alert', hidden: true });
        function check(id) {
            var why = cell.row.check(id) || '';
            if (problem.textContent !== why) { problem.textContent = why; }
            problem.hidden = !why;
            return why;
        }
        var field = ui.text({
            label: row.label, value: row.value, mono: true,
            onInput: function (text) { check(tidyId(text)); },
            onChange: function (text) {
                var id = tidyId(text);
                var why = check(id);
                if (!why) {
                    cell.tell('onChange', id);
                } else if (id !== cell.row.value) {
                    ui.toast(SM.t('inspector.idKept', { why: why, id: cell.row.value }), 'warning');
                }
                field.input.value = cell.row.value;
                check(cell.row.value);
            }
        });
        check(row.value);
        return {
            node: el('div', { class: 'sm-insp-field' }, [field, problem, el('p', { class: 'sm-hint', text: row.hint })]),
            update: function (next) {
                if (document.activeElement === field.input) { return; }
                field.input.value = next.value;
                check(next.value);
            }
        };
    };

    // "My Ring" -> "my_ring", what can be put right is not worth a complaint
    function tidyId(text) { return text.trim().toLowerCase().replace(/[\s-]+/g, '_'); }

    ROWS.select = function (cell) {
        var row = cell.row;
        var select = ui.select({
            label: row.label, help: row.help, value: row.value, options: row.options,
            onChange: function (v) { cell.tell('onChange', v); }
        });
        return { node: withHint(select, row.hint), update: function (next) { select.setValue(next.value); } };
    };

    // A picture or a video: the ones there are, or one from this computer.
    var FROM_DISK = '/';        // no file is called that
    ROWS.picture = function (cell) {
        var row = cell.row;
        var picker = el('input', { type: 'file', hidden: true, accept: row.video ? 'video/*' : 'image/*' });
        picker.addEventListener('change', function () {
            var file = picker.files[0];
            picker.value = '';
            if (file) { cell.tell('onFile', file); }
        });
        var select = ui.select({
            label: row.label, help: row.help, value: row.value, options: row.options,
            onChange: function (v) {
                if (v !== FROM_DISK) { cell.tell('onChange', v); return; }
                select.setValue(cell.row.value);
                picker.click();
            }
        });
        select.appendChild(picker);
        return { node: select, update: function (next) { select.setValue(next.value); } };
    };

    // The small buttons at the end of a row.
    // tool = {part, icon, label, title, on, menu, open, onClick(button)}, or {label, title} for just a word
    function toolBox(cell) {
        var tools = cell.row.tools || [];
        if (!tools.length) { return []; }
        return [el('span', { class: 'sm-insp-tools' }, tools.map(function (tool, i) {
            if (!tool.part) { return el('span', { class: 'sm-insp-tag', text: tool.label, title: tool.title }); }
            var button = ui.button({
                icon: tool.icon, label: tool.label, title: tool.title, kind: 'ghost', small: true,
                onclick: function () { cell.row.tools[i].onClick(button); }
            });
            button.setAttribute('data-part', tool.part);
            if (tool.on) { button.classList.add('sm-btn-on', 'sm-insp-chip'); }
            if (tool.menu) { button.setAttribute('aria-haspopup', 'menu'); }
            if (tool.open !== undefined) { button.setAttribute('aria-expanded', tool.open ? 'true' : 'false'); }
            return button;
        }))];
    }

    // ---- from one thing to tune to its rows
    // item = {id, label, help, hint, spoken, depth, tools,
    //         type, value, min, max, step,
    //         angle: it is kept in turns, spot: it is a place on the fin, guess: its ends are a guess,
    //         read(): the value right now, write(value)}
    function itemRows(item) {
        if (item.type === 'float' || item.type === 'int') { return [sliderRow(item)]; }
        if (item.type === 'bool') {
            return [{ id: item.id, type: 'toggle', depth: item.depth, label: item.label, help: item.help, value: !!item.value, onChange: item.write }];
        }
        return item.type === 'vec3' && isColour(item) ? [colourRow(item)] : vectorRows(item);
    }

    function sliderRow(item) {
        var known = isNumber(item.min) && isNumber(item.max) && item.max > item.min;
        var ends = known ? item : guessEnds(item);
        var row = {
            id: item.id, type: 'slider', depth: item.depth, label: item.label, help: item.help, spoken: item.spoken,
            integer: item.type === 'int', tools: item.tools, guess: !known || !!item.guess,
            value: isNumber(item.value) ? item.value : 0,
            min: ends.min, max: ends.max, step: ends.step || (item.type === 'int' ? 1 : 0.01),
            onInput: item.write
        };
        if (item.angle) {
            row.label = SM.t('inspector.degrees', { label: item.label });
            row.spoken = item.spoken ? SM.t('inspector.degrees', { label: item.spoken }) : undefined;
            row.help = SM.t('inspector.degreesHint');
            row.value = toDegrees(row.value);
            row.min = toDegrees(row.min);
            row.max = toDegrees(row.max);
            row.step = 1;
            row.onInput = function (degrees) { item.write(toTurns(degrees)); };
        }
        return row;
    }

    // Ends for a number that came without any.
    function guessEnds(item) {
        if (item.spot) { return { min: -0.5, max: 0.5, step: 0.005 }; }
        var size = Math.abs(item.value) || 0;
        var top = size <= 1 ? 1 : Math.ceil(size * 2);
        return {
            min: item.value < 0 ? -top : 0, max: top,
            step: item.type === 'int' || top > 40 ? 1 : (top > 4 ? 0.1 : 0.01)
        };
    }

    // Three numbers are a colour, unless they can't be one (a direction, a speed for each
    // axis). Ends that were guessed from a full red may go up to 2, that says nothing.
    // Once seen as plain numbers they stay that way, or the sliders would turn into a
    // colour in the middle of a drag.
    function isColour(item) {
        var outside = item.value.some(function (c) { return c < 0 || c > 1; });
        if (outside || item.min < 0 || item.max > (item.guess ? 2 : 1)) { notColours[item.id] = true; }
        return !notColours[item.id];
    }

    function colourRow(item) {
        return {
            id: item.id, type: 'colour', depth: item.depth, label: item.label, help: item.help, spoken: item.spoken,
            tools: item.tools, value: item.value,
            onInput: function (rgb) { item.write(rgb.map(function (c) { return Math.round(c * 1000) / 1000; })); }
        };
    }

    // A name, then one short slider for each number.
    function vectorRows(item) {
        var names = item.spot ? [SM.t('inspector.leftRight'), SM.t('inspector.downUp')] : ['x', 'y', 'z', 'w'];
        return [headRow(item), {
            id: item.id + ' numbers', type: 'group', look: 'pair', depth: item.depth,
            value: item.value.map(function (number, i) {
                return sliderRow({
                    id: names[i], label: names[i], spoken: (item.spoken || item.label) + ', ' + names[i],
                    type: 'float', value: number, min: item.min, max: item.max, step: item.step,
                    guess: item.guess, spot: item.spot,
                    write: function (v) {
                        var all = item.read().slice();
                        all[i] = v;
                        item.write(all);
                    }
                });
            })
        }];
    }

    function headRow(item) {
        return { id: item.id, type: 'head', depth: item.depth, label: item.label, help: item.help, hint: item.hint, tools: item.tools };
    }

    // The rows of a suit slider: one value for both fins, or one for each. `item` says how
    // to show it, and which ends to use when the config entry has none.
    function uniformRows(uniform, item) {
        if (!uniform.perFin) { return itemRows(sideItem(uniform, 'both', item)); }
        return ['left', 'right'].reduce(function (rows, fin) {
            var label = SM.t(fin === 'left' ? 'inspector.leftFin' : 'inspector.rightFin');
            return rows.concat(itemRows(sideItem(uniform, fin, {
                id: item.id + ' ' + fin, label: label, spoken: (item.spoken || item.label) + ', ' + label, depth: (item.depth || 0) + 1,
                angle: item.angle, spot: item.spot, min: item.min, max: item.max, step: item.step
            })));
        }, [headRow(item)]);
    }

    function sideItem(uniform, fin, item) {
        var side = fin === 'both' ? uniform : uniform[fin];
        return Object.assign({}, item, {
            type: side.type, value: side.value,
            min: isNumber(side.min) ? side.min : item.min,
            max: isNumber(side.max) ? side.max : item.max,
            step: isNumber(side.step) ? side.step : item.step,
            read: function () {
                var now = store.uniform(uniform.name);
                return (fin === 'both' ? now : now[fin]).value;
            },
            write: function (value) { actions.setUniformValue(uniform.name, value, fin); }
        });
    }

    // ---- changing what a layer is
    // Every change of a layer's words goes through here: copy them, change them, make
    // sure the tool can read back what it would write, then do it.
    function changeSpec(layerName, change) {
        var layer = store.layer(layerName);
        if (!layer || !layer.spec) { return; }      // gone while its menu was open
        var spec = util.deepClone(layer.spec);
        change(spec);
        dropLooseFollows(spec);
        if (SM.blocks.parseSpecLine(SM.blocks.printSpecLine(spec))) {
            actions.setSpec(layerName, spec);
        } else {
            ui.toast(SM.t('inspector.cantCombine'), 'warning');
        }
        refresh();      // when nothing came of it, the switch that was clicked goes back
    }

    // An option can take numbers away: no copies around the middle, no distance to it.
    // What such a number followed goes with it. Its link to a suit slider stays in the
    // words of the layer, so it comes back linked when the option is switched back.
    function dropLooseFollows(spec) {
        var knobs = SM.blocks.allKnobs(spec);
        Object.keys(spec.follows).forEach(function (param) {
            if (!spec.follows[param].length || !find(knobs, 'name', param)) { delete spec.follows[param]; }
        });
    }

    // Takes some options off and puts others on, kept in the order of the kind.
    function setFlags(layerName, off, on) {
        changeSpec(layerName, function (spec) {
            spec.flags = SM.blocks.kinds[spec.kind].flags.map(function (flag) { return flag.id; }).filter(function (id) {
                return on.indexOf(id) >= 0 || (spec.flags.indexOf(id) >= 0 && off.indexOf(id) < 0);
            });
        });
    }

    function setFollow(layerName, param, driver, on) {
        changeSpec(layerName, function (spec) {
            var now = spec.follows[param] || [];
            spec.follows[param] = Object.keys(SM.kit.drivers).filter(function (id) {
                return id === driver ? on : now.indexOf(id) >= 0;
            });
        });
    }

    // ---- the options of a layer
    // What a choice is about, told by one of its answers.
    var CHOICE_TITLES = {
        filled: 'inspector.drawnAs', outline: 'inspector.drawnAs',
        twinkle: 'inspector.litBy', wave: 'inspector.litBy', sound: 'inspector.litBy'
    };

    function optionRows(layer) {
        var groups = {};
        var single = [];
        SM.blocks.kinds[layer.kind].flags.forEach(function (flag) {
            if (flag.group) { (groups[flag.group] = groups[flag.group] || []).push(flag); } else { single.push(flag); }
        });
        var rows = [], last = [];
        Object.keys(groups).forEach(function (id) {
            var isBlend = groups[id].some(function (flag) { return flag.id === 'over' || flag.id === 'cut'; });
            (isBlend ? last : rows).push(choiceRow(layer, id, groups[id], isBlend));
        });
        if (single.length) { rows.push(togglesRow(layer, single)); }
        return rows.concat(last);
    }

    function togglesRow(layer, flags) {
        var value = {};
        flags.forEach(function (flag) { value[flag.id] = layer.spec.flags.indexOf(flag.id) >= 0; });
        return {
            id: 'options', type: 'toggles', value: value,
            flags: flags.map(function (flag) { return { id: flag.id, label: capital(flag.label), hint: flag.hint }; }),
            onChange: function (id, on) { setFlags(layer.name, on ? [] : [id], on ? [id] : []); }
        };
    }

    // One of a group. The blend group has one answer more than it has words: none of
    // them means that the layer adds its light.
    function choiceRow(layer, group, flags, isBlend) {
        var ids = flags.map(function (flag) { return flag.id; });
        var used = ids.filter(function (id) { return layer.spec.flags.indexOf(id) >= 0; })[0];
        var normal = flags.filter(function (flag) { return flag.on; })[0] || flags[0];
        var title = isBlend ? 'inspector.blend' : CHOICE_TITLES[ids[0]];
        return {
            id: 'option ' + group, type: 'choice', title: title ? SM.t(title) : '',
            options: isBlend ? blendOptions(ids) : flags.map(function (flag) {
                return { value: flag.id, label: capital(flag.label), hint: flag.hint };
            }),
            value: used || (isBlend ? '' : normal.id),
            onChange: function (id) { setFlags(layer.name, ids, id ? [id] : []); }
        };
    }

    function blendOptions(ids) {
        return [
            { value: '', label: SM.t('inspector.blendAdd'), hint: SM.t('inspector.blendAddHint') },
            { value: 'over', label: SM.t('inspector.blendOver'), hint: SM.t('inspector.blendOverHint') },
            { value: 'cut', label: SM.t('inspector.blendCut'), hint: SM.t('inspector.blendCutHint') }
        ].filter(function (option) { return !option.value || ids.indexOf(option.value) >= 0; });
    }

    // ---- the numbers of a layer
    // The names of the numbers a follow brings: size and bass give sizeBass. Swaying has
    // two (how far, how often), turning only has its speed.
    function followNames(param, driver) {
        if (driver === 'spin') { return [param + 'Speed']; }
        var amount = param + driver.charAt(0).toUpperCase() + driver.slice(1);
        return driver === 'sway' ? [amount, amount + 'Speed'] : [amount];
    }

    // {sizeBass: {param: 'size', driver: 'bass', first: true, speed: false}, ...}
    function followKnobs(spec) {
        var out = {};
        Object.keys(spec ? spec.follows : {}).forEach(function (param) {
            spec.follows[param].forEach(function (driver) {
                followNames(param, driver).forEach(function (name, i) {
                    out[name] = { param: param, driver: driver, first: i === 0, speed: i > 0 || driver === 'spin' };
                });
            });
        });
        return out;
    }

    // An angle is a number that may keep turning, and so is what its follows add to it.
    function isAngle(kind, knob, follow) {
        if (knob.type !== 'float' || knob.rate || (follow && follow.speed)) { return false; }
        if (knob.handle === 'angle') { return true; }
        var param = find(kind.params, 'id', follow ? follow.param : knob.name);
        return !!param && param.drivers.some(function (id) { return SM.kit.drivers[id].angleOnly; });
    }

    function isSpot(knob) { return knob.type === 'vec2' && (knob.handle === 'move' || knob.name === 'at'); }

    function isTunable(knob) { return ['float', 'int', 'bool', 'vec2', 'vec3'].indexOf(knob.type) >= 0; }

    function numberRows(layer) {
        var kind = SM.blocks.kinds[layer.kind];
        var knobs = SM.blocks.allKnobs(layer.spec).filter(isTunable);
        var follows = followKnobs(layer.spec);
        return knobs.reduce(function (rows, knob) {
            if (follows[knob.name]) { return rows; }        // it sits under the number it belongs to
            var added = knobs.filter(function (k) { return follows[k.name] && follows[k.name].param === knob.name; });
            return [knob].concat(added).reduce(function (all, k) {
                return all.concat(knobRows(layer, kind, k, follows[k.name]));
            }, rows);
        }, []);
    }

    function knobRows(layer, kind, knob, follow) {
        var param = follow ? null : find(kind.params, 'id', knob.name);
        var item = knobItem(layer, knob, {
            depth: follow ? 1 : 0,
            label: follow ? shortLabel(kind, knob, follow) : knob.label,
            spoken: follow ? knob.label : undefined,
            angle: isAngle(kind, knob, follow),
            // the handles on the fin are only there while the layer is switched on
            hint: isSpot(knob) && !layer.off ? SM.t('inspector.dragIt') : '',
            tools: [].concat(
                param ? followTool(layer, param) : [],
                follow && follow.first ? unfollowTool(layer, follow) : [],
                knob.type === 'bool' ? [] : linkTool(layer, knob, false))
        });
        if (!knob.bound) { return itemRows(item); }
        var uniform = store.uniform(knob.bound);
        return uniform ? uniformRows(uniform, item) : [headRow(Object.assign(item, { hint: SM.t('inspector.linkLost') }))];
    }

    // "Size, the low sounds" sits right under "Size", so that word is not said twice.
    // Who can't see the row above still hears all of it.
    function shortLabel(kind, knob, follow) {
        var start = find(kind.params, 'id', follow.param).label + ', ';
        return knob.label.indexOf(start) === 0 ? knob.label.slice(start.length) : knob.label;
    }

    function knobItem(layer, knob, more) {
        function read() {
            var now = store.layer(layer.name);
            var own = now && find(now.knobs, 'name', knob.name);
            return own ? own.value : knob.def;
        }
        return Object.assign({
            id: 'knob ' + layer.name + ' ' + knob.name, label: knob.label, help: knob.help, type: knob.type,
            value: read(), min: knob.min, max: knob.max, step: knob.step, spot: isSpot(knob),
            read: read,
            write: function (value) { actions.setKnob(layer.name, knob.name, value); }
        }, more);
    }

    // The numbers of a hand written layer. What is known about them comes from the
    // catalogue, from their comment, or is a guess.
    function handKnobRows(layer) {
        var kind = SM.blocks.kinds[layer.kind];
        var follows = followKnobs(layer.spec);
        return layer.knobs.reduce(function (rows, own) {
            var knob = Object.assign({}, own.meta, { name: own.name, type: own.type });
            return rows.concat(itemRows(knobItem(layer, knob, {
                guess: true,
                angle: isAngle(kind, knob, follows[knob.name]),
                hint: isSpot(knob) && !layer.off ? SM.t('inspector.dragIt') : '',
                tools: knob.type === 'bool' ? [] : [linkTool(layer, knob, true)]
            })));
        }, []);
    }

    // ---- following: the sound, the beat, a boop
    function followTool(layer, param) {
        return {
            part: 'follow', icon: 'plus', label: SM.t('inspector.follow'), title: SM.t('inspector.followHint'), menu: true,
            onClick: function (button) {
                var used = layer.spec.follows[param.id] || [];
                ui.menu(button, param.drivers.map(function (id) {
                    var on = used.indexOf(id) >= 0;
                    return {
                        label: SM.kit.drivers[id].label, hint: SM.kit.drivers[id].hint, checked: on, icon: on ? 'check' : null,
                        onclick: function () { setFollow(layer.name, param.id, id, !on); }
                    };
                }));
            }
        };
    }

    function unfollowTool(layer, follow) {
        return {
            part: 'unfollow', icon: 'close', title: SM.t('inspector.unfollow', { what: SM.kit.drivers[follow.driver].label }),
            onClick: function () { setFollow(layer.name, follow.param, follow.driver, false); }
        };
    }

    // ---- linking a number to a suit slider
    function linkTool(layer, knob, byHand) {
        var name = knob.bound ? words(knob.bound) : '';
        return {
            part: 'link', icon: 'link', label: name, on: !!name, menu: true,
            title: name ? SM.t('inspector.linked', { name: name }) : SM.t('inspector.link'),
            onClick: function (button) {
                ui.menu(button, byHand ? handLinkMenu(layer.name, knob) : (knob.bound ? boundMenu : freeMenu)(layer.name, knob));
            }
        };
    }

    function freeMenu(layerName, knob) {
        return [
            { label: SM.t('inspector.link'), icon: 'link', onclick: function () { actions.bindKnob(layerName, knob.name, { perFin: false }); } },
            { label: SM.t('inspector.linkPerFin'), icon: 'fins', onclick: function () { actions.bindKnob(layerName, knob.name, { perFin: true }); } }
        ].concat(colourItems(layerName, knob), shareItems(layerName, knob));
    }

    function boundMenu(layerName, knob) {
        return [
            {
                label: SM.t(knob.type === 'vec3' ? 'inspector.unlinkColour' : 'inspector.unlink'), icon: 'unlink',
                onclick: function () { actions.unbindKnob(layerName, knob.name); }
            },
            {
                label: SM.t('inspector.showSuit'), icon: 'sliders', disabled: !store.uniform(knob.bound),
                onclick: function () { showSuitSlider(knob.bound); }
            }
        ].concat(colourItems(layerName, knob), shareItems(layerName, knob));
    }

    // In a hand written layer the number leaves the layer for good, so tell where it went.
    function handLinkMenu(layerName, knob) {
        return [{
            label: SM.t('inspector.link'), icon: 'link',
            onclick: function () {
                var done = actions.bindKnob(layerName, knob.name, { perFin: false });
                if (done) { ui.toast(SM.t('inspector.nowSuit', { name: words(done.uniform || knob.name) }), 'good'); }
            }
        }];
    }

    // A number that already is a suit slider is moved over to another one by its word.
    function linkTo(layerName, knob, uniformName) {
        if (!knob.bound) { actions.bindKnob(layerName, knob.name, { uniform: uniformName }); return; }
        changeSpec(layerName, function (spec) { spec.binds[knob.name] = uniformName; });
    }

    // A suit slider made by hand may have a name that can't be in the words of a layer.
    // The link would be lost without a word, so it is not offered.
    function canLink(layerName, knob, uniformName) {
        var spec = util.deepClone(store.layer(layerName).spec);
        spec.binds[knob.name] = uniformName;
        var back = SM.blocks.parseSpecLine(SM.blocks.printSpecLine(spec));
        return !!back && back.binds[knob.name] === uniformName;
    }

    function colourItems(layerName, knob) {
        if (knob.type !== 'vec3') { return []; }
        return [['mainColor', 'inspector.useMain'], ['accentColor', 'inspector.useAccent']].filter(function (one) {
            return one[0] !== knob.bound;
        }).map(function (one) {
            return { label: SM.t(one[1]), icon: 'palette', onclick: function () { linkTo(layerName, knob, one[0]); } };
        });
    }

    // The other suit sliders of the same type. The standard ones are left out: the two
    // colours have their own line in the menu, and a tempo of 120 is no size.
    function shareItems(layerName, knob) {
        var others = store.state.doc.animation.uniforms.filter(function (u) {
            var type = u.perFin ? u.left.type : u.type;
            return type === knob.type && u.name !== knob.bound && !SM.kit.standardSuit[u.name] && canLink(layerName, knob, u.name);
        }).map(function (u) {
            return {
                label: SM.t('inspector.share', { name: words(u.name) }), hint: SM.t('inspector.shareHint'),
                onclick: function () { linkTo(layerName, knob, u.name); }
            };
        });
        return others.length ? ['line'].concat(others) : [];
    }

    // ---- the section of the layer
    function layerRows(doc) {
        if (doc.format !== 1) {
            return [hintRow(doc.problems.length ? 'inspector.brokenFile'
                : (store.state.doc.animation.uniforms.length ? 'inspector.byHandFile' : 'inspector.byHandBare'))];
        }
        if (!doc.layers.length) { return [hintRow('inspector.noLayer')]; }
        var layer = store.selectedLayer();
        if (!layer) { return [hintRow('inspector.pickLayer')]; }
        return offRows(layer).concat(isByHand(layer) ? handRows(layer) : toolRows(layer));
    }

    function hintRow(key) { return { id: 'hint', type: 'note', text: SM.t(key) }; }

    // A layer of the kind "write your own" is always the person's code.
    function isByHand(layer) { return !layer.managed || layer.kind === 'code'; }

    function offRows(layer) {
        return layer.off ? [{
            id: 'off', type: 'note', box: true, text: SM.t('inspector.off'), button: { label: SM.t('inspector.switchOn'), icon: 'eye' },
            onClick: function () { actions.setOff(layer.name, false); }
        }] : [];
    }

    function toolRows(layer) {
        var options = optionRows(layer).concat(layerPictureRows(layer));
        var numbers = numberRows(layer);
        return options.concat(options.length && numbers.length ? { id: 'line', type: 'line' } : [], numbers);
    }

    function handRows(layer) {
        var canReset = !!layer.spec && layer.kind !== 'code';
        return [{
            id: 'by hand', type: 'note', box: true, text: SM.t(layer.kind === 'code' ? 'inspector.ownCode' : 'inspector.byHand'),
            button: canReset ? { label: SM.t('inspector.reset'), icon: 'reset' } : undefined,
            onClick: function () { askReset(layer.name); }
        }].concat(handKnobRows(layer));
    }

    function askReset(name) {
        ui.confirm({
            title: SM.t('inspector.resetTitle'), message: SM.t('inspector.resetBody', { name: name }),
            ok: SM.t('inspector.resetOk'), danger: true
        }).then(function (yes) { if (yes) { actions.resetLayer(name); } });
    }

    // The head: the name in the list on the left, with the same icon, and what it is.
    function showHead(layer) {
        var kind = layer ? SM.blocks.kinds[layer.kind] : null;
        var what = !layer ? '' : (isByHand(layer) ? SM.t('inspector.handWritten') : kind.label);
        var sig = JSON.stringify([layer && layer.name, layer && layer.kind, what]);
        if (sig === shownHead) { return; }
        shownHead = sig;
        page.layer.section.setTitle(layer ? layer.name : SM.t('inspector.layer'));
        page.layer.section.el.classList.toggle('sm-insp-named', !!layer);
        ui.clear(page.icon);
        if (kind) { page.icon.appendChild(ui.icon(kind.icon)); }
        page.kind.textContent = what;
    }

    // ---- the section of the suit sliders
    function suitRows(doc, animation) {
        if (!animation.uniforms.length) { return [hintRow(doc.format === 1 ? 'inspector.suitNone' : 'inspector.suitNoneByHand')]; }
        var links = linksOf(doc);
        return animation.uniforms.reduce(function (rows, uniform) {
            var name = uniform.name;
            var open = !!openOptions[name];
            var link = links[name] || {};
            var tools = [{
                part: 'options', icon: 'more', title: SM.t('inspector.options', { name: words(name) }), open: open,
                onClick: function () { openOptions[name] = !open; refresh(); }
            }];
            if (!isUsed(doc, name)) { tools.unshift({ label: SM.t('inspector.unused'), title: SM.t('inspector.unusedHint') }); }
            return rows.concat(
                uniformRows(uniform, { id: 'suit ' + name, label: words(name), help: aboutSuit(name, link), tools: tools, spot: link.spot }),
                open ? suitOptions(doc, uniform) : []);
        }, []);
    }

    // What the layers use the suit sliders for, as far as it changes how they are shown:
    // {ringAt: {spot: true}, ringTurn: {angle: true}}
    function linksOf(doc) {
        var links = {};
        doc.layers.forEach(function (layer) {
            if (!layer.spec) { return; }
            var follows = followKnobs(layer.spec);
            SM.blocks.allKnobs(layer.spec).forEach(function (knob) {
                if (!knob.bound) { return; }
                var link = links[knob.bound] = links[knob.bound] || { spot: false, angle: false };
                link.spot = link.spot || isSpot(knob);
                link.angle = link.angle || isAngle(SM.blocks.kinds[layer.spec.kind], knob, follows[knob.name]);
            });
        });
        return links;
    }

    // The real name, and a word on the ones whose name says too little.
    function aboutSuit(name, link) {
        var about = { bpm: 'inspector.aboutBpm', audioReact: 'inspector.aboutReact' }[name] || (link.angle ? 'inspector.inTurns' : '');
        return (about ? SM.t(about) + ' ' : '') + SM.t('inspector.realName', { name: name });
    }

    // Declared in the file by its name, or as a sum over it: speedPhase, speedCycles, speed_sizePhase
    function isDeclared(doc, name) {
        return doc.uniforms.some(function (u) {
            var sum = /^(.+)(Phase|Cycles)$/.exec(u.name);
            return u.name === name || (!!sum && sum[1].split('_').indexOf(name) >= 0);
        });
    }

    // The page only holds the file of the left fin. When the right one has its own, a suit
    // slider that looks useless here may be the one that moves it.
    function hasTwoFiles() {
        var animation = store.state.doc.animation;
        return animation.leftShader !== animation.rightShader;
    }

    function isUsed(doc, name) { return hasTwoFiles() || isDeclared(doc, name); }

    // The options of a suit slider unfold right under it.
    function suitOptions(doc, uniform) {
        var name = uniform.name;
        var side = uniform.perFin ? uniform.left : uniform;
        var isVec3 = side.type === 'vec3';
        var rows = [];
        // a colour always runs from 0 to 1, there is nothing to choose
        if (!isVec3 || side.min < 0 || side.max > 1) { rows = endsRows(name, side); }
        var flags = [{ id: 'perFin', label: SM.t('inspector.perFin'), hint: SM.t('inspector.perFinHint') }];
        if (isVec3) { flags.push({ id: 'rainbow', label: SM.t('inspector.rainbowColour') }); }
        if (side.type === 'float') { flags.push({ id: 'rainbow', label: SM.t('inspector.rainbowNumber') }); }
        rows.push({
            id: 'flags', type: 'toggles', flags: flags, value: { perFin: uniform.perFin, rainbow: !!side.rainbow },
            onChange: function (id, on) {
                if (id === 'perFin') { actions.setUniformPerFin(name, on); } else { actions.setUniformMeta(name, { rainbow: on }); }
            }
        });
        if (isVec3) { rows.push(suitColourRow(name, side)); }
        rows.push(removeRow(doc, name));
        return { id: 'suit options ' + name, type: 'group', look: 'panel', value: rows };
    }

    function endsRows(name, side) {
        var rows = [{
            id: 'ends', type: 'ends', value: { min: side.min, max: side.max, step: side.step },
            onChange: function (key, v) { setEnds(name, key, side.type === 'int' ? Math.round(v) : v); }
        }];
        var onPage = side.type === 'float' || side.type === 'int';
        if (!onPage || !isNumber(side.min) || !isNumber(side.max)) {
            rows.push({ id: 'not on page', type: 'note', text: SM.t(onPage ? 'inspector.noEnds' : 'inspector.notOnPage') });
        }
        return rows;
    }

    function suitColourRow(name, side) {
        return {
            id: 'suit colour', type: 'choice', title: SM.t('inspector.suitColour'),
            options: [
                { value: 'no', label: SM.t('inspector.suitColourNo') },
                { value: 'main', label: SM.t('inspector.suitColourMain') },
                { value: 'accent', label: SM.t('inspector.suitColourAccent') }
            ],
            value: side.externalColorAnalogous ? 'accent' : (side.externalColor ? 'main' : 'no'),
            onChange: function (v) {
                actions.setUniformMeta(name, { externalColor: v === 'main', externalColorAnalogous: v === 'accent' });
            }
        };
    }

    function removeRow(doc, name) {
        var why = isUsed(doc, name) ? whyUsed(doc, name) : '';
        return {
            id: 'remove', type: 'note', text: why,
            button: { label: SM.t('inspector.remove'), icon: 'trash', kind: 'danger', disabled: !!why },
            onClick: function () {
                delete openOptions[name];
                actions.removeUniform(name);
                ui.toast(SM.t('inspector.removed', { name: words(name) }));
            }
        };
    }

    function whyUsed(doc, name) {
        // comments don't count: the @layer line may still hold the link of a number that is not there
        var word = new RegExp('\\b' + name.replace(/\W/g, '\\$&') + '(Phase|Cycles)?\\b');
        var layers = doc.layers.filter(function (layer) { return word.test(layer.text.replace(/\/\/.*/g, '')); })
            .map(function (layer) { return layer.name; });
        if (layers.length) { return SM.t('inspector.usedByLayers', { layers: layers.join(', ') }); }
        if (!isDeclared(doc, name)) { return SM.t('inspector.usedByRight'); }
        if (doc.format !== 1) { return SM.t('inspector.usedByCode'); }
        return SM.t(name === 'bpm' ? 'inspector.usedByBeat' : (name === 'audioReact' ? 'inspector.usedBySound' : 'inspector.usedByCode'));
    }

    // Lowest, highest or step. The value is pulled between the new ends in the same undo step.
    function setEnds(name, key, v) {
        var uniform = store.uniform(name);
        var side = uniform.perFin ? uniform.left : uniform;
        var next = { min: side.min, max: side.max, step: side.step };
        next[key] = v;
        var wrong = !isNumber(v) ? 'inspector.endsNumber'
            : (key === 'step' && v <= 0 ? 'inspector.endsStep' : (next.min >= next.max ? 'inspector.endsOrder' : null));
        if (wrong) { ui.toast(SM.t(wrong), 'warning'); return; }
        actions.editAnimation(function (animation) {
            var u = find(animation.uniforms, 'name', name);
            (u.perFin ? [u.left, u.right] : [u]).forEach(function (s) {
                s[key] = v;
                if (key !== 'step') { s.value = Array.isArray(s.value) ? s.value.map(inside) : inside(s.value); }
                function inside(x) { return Math.min(isNumber(s.max) ? s.max : x, Math.max(isNumber(s.min) ? s.min : x, x)); }
            });
        }, { coalesce: 'meta:' + name, label: 'suit slider' });
    }

    function showSuitSlider(name) {
        openOptions[name] = true;
        refresh();
        var node = page.suit.list.nodeOf('suit ' + name);
        if (!node) { return; }
        node.scrollIntoView({ block: 'center' });
        node.querySelector('[data-part="options"]').focus({ preventScroll: true });
    }

    // ---- the section of the animation
    var SCALES = [1, 0.9, 0.75, 0.7, 0.5];

    function animationRows(open) {
        var animation = open.animation;
        function set(field) { return function (text) { actions.setAnimationField(field, text); }; }
        return [
            { id: 'name', type: 'text', label: SM.t('inspector.name'), value: animation.name || '', onInput: set('name') },
            {
                id: 'emoji', type: 'text', label: SM.t('inspector.emoji'), help: SM.t('inspector.emojiHint'),
                value: animation.emoji || '', short: true, mayBeEmpty: true, onInput: set('emoji')
            },
            idRow(open),
            scaleRow(animation)
        ].concat(pictureRows(animation));
    }

    function idRow(open) {
        var isNew = !!open.origin.isNew;
        return {
            id: 'id', type: 'id', label: SM.t('inspector.id'), value: open.animation.key, locked: !isNew,
            hint: SM.t(isNew ? 'inspector.idHint' : 'inspector.idLocked'),
            check: function (id) {
                var library = store.state.library;
                return SM.config.validateKey(id) ||
                    (library && library.byKey[id] ? SM.t('inspector.idTaken', { id: id }) : null);
            },
            onChange: function (id) { actions.setAnimationField('key', id); }
        };
    }

    function scaleRow(animation) {
        var scale = animation.renderScale || 1;
        var scales = SCALES.indexOf(scale) >= 0 ? SCALES : SCALES.concat(scale).sort(function (a, b) { return b - a; });
        return {
            id: 'scale', type: 'select', label: SM.t('inspector.drawnAt'), hint: SM.t('inspector.drawnAtHint'), value: String(scale),
            options: scales.map(function (s) { return { value: String(s), label: SM.t('inspector.percent', { n: Math.round(s * 100) }) }; }),
            onChange: function (v) { actions.setAnimationField('renderScale', parseFloat(v)); }
        };
    }

    // ---- pictures and videos
    function isPicture(resource) { return resource.type === 'image' || resource.type === 'video'; }

    function pictureRows(animation) {
        var pictures = animation.resources.filter(isPicture);
        if (!pictures.length) { return []; }
        var title = SM.t(find(pictures, 'type', 'video') ? 'inspector.videos' : 'inspector.pictures');
        return [{ id: 'pictures', type: 'title', text: title }].concat(pictures.map(pictureRow));
    }

    // The picture of a picture layer is the first thing one wants to change on it, so it
    // sits with its options too.
    function layerPictureRows(layer) {
        var name = layer.spec.binds.image;
        return store.state.doc.animation.resources.filter(function (r) { return r.name === name && isPicture(r); }).map(pictureRow);
    }

    function pictureRow(resource) {
        var isVideo = resource.type === 'video';
        var names = namesOf(isVideo ? 'video' : 'images');
        var options = names.map(function (name) { return { value: name, label: name }; });
        if (!resource.file) {
            options.unshift({ value: '', label: SM.t(isVideo ? 'inspector.pickVideo' : 'inspector.pickPicture'), disabled: true });
        } else if (names.indexOf(resource.file) < 0) {
            options.unshift({ value: resource.file, label: resource.file });
        }
        return {
            id: 'picture ' + resource.name, type: 'picture', video: isVideo,
            // uPicture2 -> "picture 2", iChannel1 -> "channel 1"
            label: words(resource.name.replace(/^[ui](?=[A-Z])/, '')).replace(/([a-z])(\d+)$/, '$1 $2'),
            help: SM.t('inspector.realName', { name: resource.name }),
            value: resource.file || '', options: options.concat({ value: FROM_DISK, label: SM.t('inspector.fromDisk') }),
            onChange: function (file) { actions.setResourceFile(resource.name, file); },
            onFile: function (file) { useFile(resource, file); }
        };
    }

    // The names come a moment later. Until then the row only offers the file it has.
    function namesOf(kind) {
        if (!fileNames[kind]) {
            var round = fileRound;
            fileNames[kind] = [];
            SM.files.list(kind).then(function (names) {
                if (round !== fileRound) { return; }
                fileNames[kind] = names;
                refresh();
            });
        }
        return fileNames[kind];
    }

    function askFileNames() {
        fileRound++;
        fileNames = {};
        refresh();
    }

    // A file from this computer. The page can show it, but the tool only ever writes the
    // shader and the config entry, so say that the file has to go to the suit as well.
    function useFile(resource, file) {
        var kind = resource.type === 'video' ? 'video' : 'images';
        var wasThere = namesOf(kind).indexOf(file.name) >= 0;
        SM.files.addAsset(file);
        SM.files.list(kind).then(function (names) {
            if (names.indexOf(file.name) < 0) {
                ui.toast(SM.t(kind === 'video' ? 'inspector.badVideo' : 'inspector.badPicture', { file: file.name }), 'warning');
                return;
            }
            actions.setResourceFile(resource.name, file.name);
            if (!wasThere) { ui.toast(SM.t('inspector.copyFile', { file: file.name, folder: SM.engine.paths[kind] })); }
        });
    }

    // ---- keeping the column in step with the document
    var working = false;
    var again = false;

    // Taking a row off the page can end a typed number, which changes the document while
    // we are still busy with it. That change is picked up in a second round.
    function refresh() {
        again = true;
        if (working) { return; }
        working = true;
        try {
            for (var round = 0; again && round < 4; round++) {
                again = false;
                draw();
            }
        } finally {
            working = false;
        }
    }

    var drawnFor = 0;           // what `opened` was in the last round

    function draw() {
        var open = store.state.doc;
        var parts = [page.layer, page.suit, page.animation];
        page.nothing.hidden = !!open;
        parts.forEach(function (part) { part.section.el.hidden = !open; });
        if (!open || drawnFor !== opened) {
            drawnFor = opened;
            parts.forEach(function (part) { part.list.sync([]); });     // nothing of the one before may stay
        }
        if (!open) { return; }
        var doc = store.parsed();
        showHead(store.selectedLayer());
        page.layer.list.sync(layerRows(doc));
        page.suit.list.sync(suitRows(doc, open.animation));
        page.animation.list.sync(animationRows(open));
    }

    function onOpen() {
        opened++;
        openOptions = {};
        notColours = {};
        askFileNames();
        host.scrollTop = 0;
    }

    // Another layer: start at its top. A number that is still being typed belongs to the
    // layer it was typed for, so it is taken over first.
    function onSelection() {
        var typing = document.activeElement;
        if (typing && host.contains(typing) && /^(number|text)$/.test(typing.type)) { typing.blur(); }
        refresh();
        host.scrollTop = 0;
    }

    // ---- building the column
    function addPart(column, id, options) {
        var section = ui.section(options);
        var box = el('div', { class: 'sm-insp-list' });
        section.body.appendChild(box);
        column.appendChild(section.el);
        page[id] = { section: section, list: rowList(box) };
    }

    inspector.mount = function (node) {
        host = node;
        var column = el('div', { class: 'sm-insp' });
        page.nothing = el('p', { class: 'sm-hint sm-insp-nothing', text: SM.t('inspector.nothing') });
        column.appendChild(page.nothing);

        page.icon = el('span', { class: 'sm-insp-icon' });
        page.kind = el('span', { class: 'sm-insp-kind' });
        addPart(column, 'layer', { title: SM.t('inspector.layer'), actions: [page.kind] });
        page.layer.section.head.insertBefore(page.icon, page.layer.section.head.firstChild);
        addPart(column, 'suit', { title: SM.t('inspector.suit'), hint: SM.t('inspector.suitHint') });
        addPart(column, 'animation', { title: SM.t('inspector.animation') });
        host.appendChild(column);

        store.on('doc', refresh);
        store.on('selection', onSelection);
        store.on('open', onOpen);
        store.on('saved', refresh);             // a saved animation keeps its id
        store.on('library', askFileNames);      // other ids are taken, other pictures are there
        store.on('assets', askFileNames);
        refresh();
    };
})(typeof window !== 'undefined' ? window : globalThis);
