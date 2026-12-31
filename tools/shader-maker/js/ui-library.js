// Shader maker, the dialogs around the work: welcome, start a new animation,
// open one, save it, download it, and how it all works.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui;
    var store = SM.store;
    var actions = SM.actions;

    SM.strings.add('en', {
        'library.welcomeTitle': 'Make an animation for the fins',
        'library.welcomeLead': 'Stack a few shapes and patterns, move their sliders, and watch both fins of the suit play it live, no code needed.',
        'library.resume': 'Pick up where you left off',
        'library.resumeWhat': '{name}, {ago}',
        'library.starters': 'Start from a ready made one',
        'library.openExisting': 'Open an animation that exists',
        'library.howItWorks': 'How this works',

        'library.agoNow': 'a moment ago',
        'library.agoMinutesOne': 'a minute ago',
        'library.agoMinutesMany': '{n} minutes ago',
        'library.agoHoursOne': 'an hour ago',
        'library.agoHoursMany': '{n} hours ago',
        'library.agoDaysOne': 'yesterday',
        'library.agoDaysMany': '{n} days ago',

        'library.unsavedTitle': 'Save "{name}" first?',
        'library.unsavedNew': 'It was never saved. If you open something else now, all of it is gone.',
        'library.unsavedChanges': 'If you open something else now, everything you changed since the last save is gone.',
        'library.waitingTitle': 'What about "{name}"?',
        'library.waitingNew': 'You were working on it {ago} and it was never saved. If you open something else now, all of it is gone.',
        'library.waitingChanges': 'You were working on it {ago}. If you open something else now, everything you changed since the last save is gone.',
        'library.saveFirst': 'Save it first',
        'library.pickItUp': 'Pick it up',
        'library.throwAway': 'Throw it away',
        'library.throwChanges': 'Throw the changes away',

        'library.newTitle': 'Start a new animation',
        'library.newHint': 'Pick the one closest to your idea. You can change everything in it afterwards.',
        'library.starterFailed': 'That one could not be started. {why}',

        'library.openTitle': 'Open an animation',
        'library.search': 'Search by name or id',
        'library.list': 'Animations',
        'library.reading': 'Reading the list...',
        'library.noMatch': 'Nothing here is called "{what}".',
        'library.noneYet': 'There is no animation in config.yaml yet.',
        'library.listProblem': 'Part of config.yaml could not be read, so some animations may be missing here.',
        'library.sound': 'sound',
        'library.picture': 'picture',
        'library.video': 'video',
        'library.openFailed': '"{name}" did not open. {why}',
        'library.fileGone': '{file} is not in {folder}.',
        'library.twoFiles': 'This one has its own file for each fin. You are looking at the left one, {file}.',
        'library.pick': 'Pick files from this computer',
        'library.pickHint': 'An animation is a .glsl file. Pick your config.yaml along with it to get its real slider values. Everything stays on this computer. You can also drop the files anywhere on this page.',
        'library.foundOne': 'Found 1 animation. Pick it from the list.',
        'library.foundMany': 'Found {n} animations. Pick one from the list.',
        'library.nothingToOpen': 'There was no .glsl file in there, so nothing was opened. Pick it too.',
        'library.giveFile': '"{name}" is drawn by {file}. Pick that file, it sits in {folder}.',
        'library.giveFileButton': 'Pick {file}',
        'library.otherFileTitle': 'Is this the right file?',
        'library.otherFile': '"{name}" is drawn by {file}, but you picked {picked}. With another file its sliders may not fit.',
        'library.otherFileOk': 'Open it anyway',
        'library.readFailed': '{file} could not be read.',

        'library.name': 'Name',
        'library.emoji': 'Emoji',
        'library.emojiHelp': 'Shows next to the name. To type one, press Windows and the full stop, or Ctrl, Cmd and Space on a Mac.',
        'library.id': 'Id',
        'library.idHint': 'The name the engine and the file use. Small letters, numbers and _ only.',
        'library.useId': 'Use {id}',
        'library.noName': 'It has no name yet.',

        'library.saveTitle': 'Save this animation',
        'library.writes': 'What gets written',
        'library.writesIn': 'In the folder {folder}',
        'library.fileNew': 'a new file',
        'library.fileThere': 'there is one already',
        'library.fileChanged': 'changed',
        'library.fileSame': 'stays the same',
        'library.filePicked': 'the file you picked goes here',
        'library.entryNew': 'gets a new entry',
        'library.entryLinesOne': '1 line changes',
        'library.entryLinesMany': '{n} lines change',
        'library.diffLabel': 'Lines that change in config.yaml',
        'library.moreLines': 'and {n} more',
        'library.nothingChanged': 'Nothing changed since the last save.',
        'library.notReady': 'Fix this first, then you can save',
        'library.showMe': 'Show me where',
        'library.linkTick': 'Yes, change {target}',
        'library.save': 'Save',
        'library.saving': 'Saving...',
        'library.saveAsNew': 'Save as a new animation',
        'library.saveAsNewHint': 'Makes a copy with its own name and id. The one you opened stays as it is.',

        'library.notSaved': 'It is not saved yet.',
        'library.writeOver': 'Write over it',
        'library.existsHint': 'Give yours another id, or write over that file. The old one is kept as a backup.',
        'library.changedHint': 'If you write over it, the version on disk is kept as a backup. You can also save yours as a new animation.',
        'library.writeLink': 'Change the file it points to',
        'library.noConfig': 'config.yaml could not be read, so it can\'t save there for you. {why} Download the files instead.',
        'library.noEngine': 'This page was not started in the engine folder, so it can\'t save there for you. Download the files instead.',

        'library.savedToast': 'Saved "{name}"',
        'library.doneTitle': 'Saved',
        'library.doneLead': '"{name}" is now in the engine folder on this computer. The suit doesn\'t have it yet.',
        'library.next': 'What next',
        'library.nextCopy': 'Put {file} and config.yaml on the suit the way you usually do.',
        'library.nextReload': 'Press Reload Config on the suit\'s web page, or restart the renderer.',
        'library.nextPick': 'Pick "{name}" in the list of animations there.',
        'library.usesFiles': 'It uses {files}. Make sure the suit has that in {folder}.',
        'library.backups': 'The versions from before are kept in the backups folder of the shader maker.',
        'library.done': 'Done',

        'library.exportTitle': 'Download this animation',
        'library.exportLead': 'An animation is two files, and the suit needs both.',
        'library.exportProblems': 'You can download it, but fix this before it goes on the suit',
        'library.shaderFile': 'the animation itself',
        'library.entryFile': 'its entry for config.yaml, with the values of the suit sliders',
        'library.configFile': 'your own config.yaml with the entry already in it',
        'library.download': 'Download',
        'library.downloadWhat': 'Download {file}',
        'library.downloaded': 'Downloaded',
        'library.copyEntry': 'Copy the entry',
        'library.copied': 'The entry is copied.',
        'library.copyByHand': 'The browser would not copy it. The entry is selected now, press Ctrl or Cmd C.',
        'library.entryLabel': 'The entry for config.yaml',
        'library.where': 'Where they go',
        'library.whereShader': '{file} goes in {folder}.',
        'library.whereEntry': 'The entry goes at the end of the animations block of config.yaml. If {key} is already in there, replace it.',
        'library.whereConfig': 'Or put the config.yaml from here in place of yours, the entry is already in it.',
        'library.whereReload': 'Then press Reload Config on the suit\'s web page, or restart the renderer.',

        'library.helpViews': 'Three views of one animation',
        'library.helpViewFins': 'The fins play it live, the way the suit does.',
        'library.helpViewLayers': 'The layers are its shapes and patterns. The top one is in front.',
        'library.helpViewCode': 'The code is the same animation written out. You never have to touch it.',
        'library.helpViewAll': 'Change one of them and the others follow.',
        'library.helpFirst': 'Your first animation',
        'library.helpFirstNew': 'Press New and pick one you like.',
        'library.helpFirstSliders': 'Click a layer, then move its sliders.',
        'library.helpFirstTry': 'Press Boop to see how it reacts. Test music plays from the start, the speaker button lets you hear it.',
        'library.helpFirstSave': 'Press Save when you like what you see.',
        'library.helpFollows': 'What "follows" means',
        'library.helpFollowsText': 'A number can follow the sound, the beat or a boop. If the size of a circle follows the low sounds, every kick of the drum makes it grow for a moment, then it falls back to the size you gave it.',
        'library.helpSuit': 'What a suit slider is',
        'library.helpSuitText': 'A normal slider is set here and stays that way on the suit. A suit slider also shows up on the suit\'s web page, so it can still move while you wear the suit. The link button next to a number makes one.',
        'library.helpFins': 'Left fin and right fin',
        'library.helpFinsText': 'Both fins play the same animation. To make them differ, give a suit slider one value per fin. That way the left one can turn one way and the right one the other.',
        'library.helpKeys': 'Keys',
        'library.keyBoop': 'B',
        'library.keyBoopWhat': 'boop, for as long as you hold it',
        'library.keyPlay': 'Space',
        'library.keyPlayWhat': 'play and pause',
        'library.keyUndo': 'Ctrl or Cmd Z',
        'library.keyUndoWhat': 'undo, add Shift to redo',
        'library.keySave': 'Ctrl or Cmd S',
        'library.keySaveWhat': 'save',
        'library.helpWords': 'Words for your own code',
        'library.helpWordsText': 'Add a layer, pick Your own code and change what is between its { }. These words work in there, and the tool adds what they need to the file by itself.',
        'library.wordUv': 'uv',
        'library.wordUvWhat': 'the spot being drawn. 0 is the middle of the fin, 0.5 its edge, up is plus',
        'library.wordR': 'r',
        'library.wordRWhat': 'how far that spot is from the middle',
        'library.wordCol': 'col',
        'library.wordColWhat': 'the picture so far. Add a colour to it to add light',
        'library.wordColours': 'mainColor, accentColor',
        'library.wordColoursWhat': 'the two suit colours',
        'library.wordTime': 'iTime',
        'library.wordTimeWhat': 'the seconds since the animation started',
        'library.wordSound': 'bass, mids, highs',
        'library.wordSoundWhat': 'how loud the low, middle and high sounds are, 0 is silent',
        'library.wordBeat': 'beat, kick',
        'library.wordBeatWhat': '1 on every beat, or right when booped, then it fades',
        'library.wordsExample': 'This line draws a hexagon that grows with the bass:',
        'library.helpLimits': 'What it can\'t do',
        'library.helpLimitSpeed': 'It can\'t tell how fast the animation runs on the Pi, which is a lot slower than this computer (sorry, Pi). Try it on the suit before you go out with it.',
        'library.helpLimitHand': 'Animations written by hand have no layers. You can still play them, move their suit sliders and edit their code.',
        'library.gotIt': 'Got it'
    });

    var library = ui.library = {};

    var PICK_ANY = '.glsl,.frag,.fs,.yaml,.yml,image/*,video/*';
    var PICK_SHADER = '.glsl,.frag,.fs';
    var DIFF_LINES = 40;        // more than this and the rest is only counted

    // ---- small helpers
    function nameOf(animation) { return animation.name || animation.key; }

    // one word for one, another for many
    function count(n, key) { return SM.t(key + (n === 1 ? 'One' : 'Many'), { n: n }); }

    // small letters without accents, to compare what people type
    function plain(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }

    function ago(at) {
        var minutes = Math.floor((Date.now() - at) / 60000);
        if (!(minutes >= 1)) { return SM.t('library.agoNow'); }
        if (minutes < 60) { return count(minutes, 'library.agoMinutes'); }
        var hours = Math.floor(minutes / 60);
        if (hours < 24) { return count(hours, 'library.agoHours'); }
        // by the calendar, so that yesterday really is yesterday
        var a = new Date(at), b = new Date();
        var days = new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate());
        return count(Math.max(1, Math.round(days / 86400000)), 'library.agoDays');
    }

    // An error as a sentence. A server that is gone gives one only a coder can read.
    function why(err) {
        var text = err && err.message ? err.message : String(err);
        return err && err.name === 'TypeError' && /fetch|network|load failed/i.test(text) ? SM.t('files.noServer') : text;
    }

    function complain(text, err) {
        if (err && root.console) { root.console.error(err); }
        ui.toast(text, 'error');
    }

    // ---- pieces the dialogs are made of
    function title(text) { return el('h3', { class: 'sm-lib-title', text: text }); }
    function hint(text) { return el('p', { class: 'sm-hint', text: text }); }
    function stack(children) { return el('div', { class: 'sm-lib-stack' }, children); }
    // takes no room while it is empty
    function slot() { return el('div', { class: 'sm-lib-slot' }); }
    function put(node, children) {
        ui.clear(node);
        children.forEach(function (c) { if (c) { node.appendChild(c); } });
    }
    function bullets(lines) {
        return el('ul', { class: 'sm-lib-bullets' }, lines.map(function (line) { return el('li', { text: line }); }));
    }

    // A framed message. level: 'error', 'warning' or 'info'
    function box(level, heading, lines, buttons) {
        return el('div', { class: 'sm-lib-box sm-lib-box-' + level, tabindex: '-1' }, [
            heading ? el('strong', { text: heading }) : null,
            lines.length > 1 ? bullets(lines) : el('p', { text: lines[0] }),
            buttons && buttons.length ? el('div', { class: 'sm-lib-box-actions' }, buttons) : null
        ]);
    }

    function relabel(button, text) { button.querySelector('span').textContent = text; }

    // What a file input was given, ready for the same files to be picked again.
    function picked(input) {
        var files = Array.prototype.slice.call(input.files || []);
        input.value = '';
        return files;
    }

    // ---- the dialogs, one of each kind at a time
    // They all close when an animation gets opened, whoever opened it.
    var shown = {};

    // o is what ui.dialog takes. Gives {el, close, alive, listen, setTitle, stay}.
    function popup(name, o) {
        var subs = [];
        var me = { alive: true, stay: false };
        var dialog = ui.dialog({
            title: o.title, body: o.body, wide: o.wide, actions: o.actions,
            onClose: function () {
                me.alive = false;
                delete shown[name];
                subs.forEach(function (off) { off(); });
                if (o.onClose) { o.onClose(); }
            }
        });
        dialog.el.classList.add('sm-lib');
        me.el = dialog.el;
        me.close = dialog.close;
        me.listen = function (event, fn) {
            subs.push(store.on(event, function (payload) { if (me.alive) { fn(payload); } }));
        };
        me.setTitle = function (text) {
            dialog.el.querySelector('h2').textContent = text;
            dialog.el.setAttribute('aria-label', text);
        };
        shown[name] = me;
        me.listen('open', function () { if (!me.stay) { me.close(); } });
        return me;
    }

    // ---- unsaved work
    var fresh = null;       // a starter the way it was opened, to see if anybody touched it
    var waiting = null;     // the working copy the welcome dialog offers, until something gets opened

    function untouchedStarter() {
        var d = store.state.doc;
        return !!d && !!fresh && d.origin.kind === 'starter' &&
            d.text === fresh.text && util.deepEqual(d.animation, fresh.animation);
    }

    library.hasUnsavedWork = function () {
        return !!waiting || ui.code.unfinished().length > 0 || (store.isDirty() && !untouchedStarter());
    };

    store.on('open', function () { waiting = null; });

    // A starter nobody touched is not work, so it must not replace the working
    // copy the browser keeps. Without this the one that plays behind the welcome
    // dialog does, and a second reload of the page loses the real work.
    var keepWorkingCopy = SM.files.saveWorkingCopy;
    SM.files.saveWorkingCopy = function () {
        if (!untouchedStarter()) { keepWorkingCopy(); } else if (!waiting) { SM.files.clearWorkingCopy(); }
    };

    function pickUp() {
        var copy = waiting;
        waiting = null;
        store.open({ key: copy.key, text: copy.text, animation: copy.animation, origin: copy.origin, saved: copy.saved });
    }

    // Says what gets lost. Gives 'stay', 'go', 'save' or 'resume'.
    function ask() {
        var work = waiting || store.state.doc;
        var never = !work.saved;
        var text = waiting ? SM.t(never ? 'library.waitingNew' : 'library.waitingChanges', { ago: ago(waiting.at) })
            : SM.t(never ? 'library.unsavedNew' : 'library.unsavedChanges');
        return new Promise(function (resolve) {
            var answer = 'stay';
            function reply(word) { return function () { answer = word; }; }
            popup('ask', {
                title: SM.t(waiting ? 'library.waitingTitle' : 'library.unsavedTitle', { name: nameOf(work.animation) }),
                body: el('p', { class: 'sm-dialog-text', text: text }),
                onClose: function () { resolve(answer); },
                actions: [
                    { label: SM.t('common.cancel'), kind: 'ghost' },
                    { label: SM.t(never ? 'library.throwAway' : 'library.throwChanges'), kind: 'danger', onclick: reply('go') },
                    waiting
                        ? { label: SM.t('library.pickItUp'), kind: 'primary', onclick: reply('resume') }
                        : { label: SM.t('library.saveFirst'), kind: 'primary', icon: 'save', onclick: reply('save') }
                ]
            });
        });
    }

    // Runs fn right away, or after a question when unsaved work would go.
    function guarded(fn) {
        if (shown.ask) { return; }
        if (!library.hasUnsavedWork()) { fn(); return; }
        ask().then(function (answer) {
            if (answer === 'go') { fn(); }
            if (answer === 'save') { library.showSave(); }
            if (answer === 'resume' && waiting) { pickUp(); }
        });
    }

    // a small picture of how it looks, once there is one. Until then the emoji stands in for it.
    function picture(host, id, make) {
        if (SM.pictures) { SM.pictures.show(host, id, make); }
    }

    // ---- starters
    function isBlank(starter) { return /^blank/i.test(starter.id) || /^blank/i.test(starter.name); }

    // behind: it only plays behind the welcome dialog, nobody asked for it
    function start(starter, behind) {
        try {
            var made = starter.build({ audioTopHz: store.state.engine.audioTopHz });
            var animation = util.deepClone(made.animation);
            var key = SM.files.freeKey('my_' + util.camelToWords(starter.id).replace(/[^a-z0-9]+/g, '_'));
            animation.key = key;
            animation.leftShader = key + '.glsl';
            animation.rightShader = key + '.glsl';
            store.open({
                key: key, text: made.text, animation: animation, saved: false,
                origin: { kind: 'starter', file: key + '.glsl', isNew: true, hash: null, link: null }
            });
            fresh = { text: store.state.doc.text, animation: util.deepClone(store.state.doc.animation) };
            // what was there before is gone for good now, so don't offer it on the next visit
            if (!behind) { SM.files.clearWorkingCopy(); }
        } catch (err) {
            complain(SM.t('library.starterFailed', { why: why(err) }), err);
        }
    }

    function starterTiles(onPick) {
        return SM.starters.list.map(function (starter) {
            var shot = el('span', { class: 'sm-lib-shot', 'aria-hidden': 'true', text: starter.emoji });
            picture(shot, 'starter:' + starter.id, function () { return starter.build({ audioTopHz: store.state.engine.audioTopHz }); });
            return el('button', { type: 'button', class: 'sm-lib-tile', onclick: function () { onPick(starter); } }, [
                shot,
                el('span', { class: 'sm-lib-tile-name', text: starter.name }),
                el('span', { class: 'sm-hint', text: starter.hint })
            ]);
        });
    }

    // ---- welcome, once at the start of the page
    library.showWelcome = function (copy) {
        if (shown.welcome) { return; }
        var list = SM.starters.list;
        var first = list.filter(function (s) { return !isBlank(s); })[0] || list[0];
        if (first && !store.state.doc) { start(first, true); }
        waiting = copy || null;

        var tiles = starterTiles(function (starter) { guarded(function () { start(starter); }); });
        var resume = waiting ? el('button', { type: 'button', class: 'sm-lib-resume', onclick: pickUp }, [
            el('span', { class: 'sm-lib-big', 'aria-hidden': 'true' }, [copy.animation.emoji || ui.icon('restart')]),
            el('span', { class: 'sm-lib-resume-text' }, [
                el('span', { class: 'sm-lib-tile-name', text: SM.t('library.resume') }),
                el('span', { class: 'sm-hint', text: SM.t('library.resumeWhat', { name: nameOf(copy.animation), ago: ago(copy.at) }) })
            ]),
            ui.icon('chevron')
        ]) : null;

        popup('welcome', {
            title: SM.t('library.welcomeTitle'), wide: true,
            body: stack([
                el('p', { class: 'sm-lib-lead', text: SM.t('library.welcomeLead') }),
                resume,
                title(SM.t('library.starters')),
                el('div', { class: 'sm-lib-tiles' }, tiles),
                el('div', { class: 'sm-lib-line' }, [
                    ui.button({ icon: 'open', label: SM.t('library.openExisting'), onclick: library.showOpen }),
                    ui.button({ icon: 'info', label: SM.t('library.howItWorks'), kind: 'ghost', onclick: library.showHelp })
                ])
            ]),
            // closed without an answer: go back to the work, it would get lost behind the starter
            onClose: function () { if (waiting) { pickUp(); } }
        });
        var best = resume || tiles[list.indexOf(first)];
        if (best) { best.focus(); }
    };

    // ---- new
    library.showNew = function () {
        if (shown.new) { return; }
        guarded(function () {
            var tiles = starterTiles(function (starter) { start(starter); });
            popup('new', {
                title: SM.t('library.newTitle'), wide: true,
                body: stack([hint(SM.t('library.newHint')), el('div', { class: 'sm-lib-tiles' }, tiles)])
            });
            if (tiles[0]) { tiles[0].focus(); }
        });
    };

    // ---- open
    library.showOpen = function () {
        if (!shown.open) { guarded(openDialog); }
    };

    function tagsOf(animation) {
        var words = { audio: 'library.sound', image: 'library.picture', video: 'library.video' };
        return Object.keys(words).filter(function (type) {
            return animation.resources.some(function (r) { return r.type === type; });
        }).map(function (type) { return SM.t(words[type]); });
    }

    function openDialog() {
        var server = store.state.mode === 'server';
        var rows = [];          // {key, node, words}, in the order of config.yaml
        var marked = null;      // the row the arrow keys are on
        var drawn = null;       // what the rows were made from
        var wanted = null;      // without a server: the animation that still needs its .glsl
        var reading = false;
        var busy = false;

        var search = el('input', {
            type: 'search', class: 'sm-text sm-lib-search', placeholder: SM.t('library.search'), 'aria-label': SM.t('library.search'),
            autocomplete: 'off', spellcheck: 'false',
            role: 'combobox', 'aria-expanded': 'true', 'aria-autocomplete': 'list', 'aria-controls': 'sm-lib-list',
            oninput: function () { filter(true); }, onkeydown: onKey
        });
        var needs = slot();
        var trouble = slot();
        var list = el('div', { class: 'sm-lib-list', id: 'sm-lib-list', role: 'listbox', tabindex: '-1', 'aria-label': SM.t('library.list') });
        // keep the typing in the search box when a row is clicked
        list.addEventListener('mousedown', function (e) { if (e.target !== list) { e.preventDefault(); } });
        var quiet = hint('');
        var browse = el('div', { class: 'sm-lib-browse' }, [search, needs, list, quiet, trouble]);
        var pickBtn = ui.button({ icon: 'file', label: SM.t('library.pick'), onclick: function () { anyFiles.click(); } });
        var anyFiles = el('input', { type: 'file', multiple: true, accept: PICK_ANY, hidden: true, onchange: takeFiles });
        var oneShader = el('input', { type: 'file', accept: PICK_SHADER, hidden: true, onchange: takeShader });

        draw();
        var me = popup('open', {
            title: SM.t('library.openTitle'),
            body: stack([browse, el('div', { class: 'sm-lib-pick' }, [pickBtn, hint(SM.t('library.pickHint'))]), anyFiles, oneShader])
        });
        if (browse.hidden) { pickBtn.focus(); }
        me.listen('library', draw);
        // the list may be older than the file on disk
        if (server) { readAgain(); }

        function readAgain() {
            reading = true;
            draw();
            SM.files.loadLibrary().then(null, function (err) {
                put(trouble, [box('warning', null, [why(err)])]);
            }).then(function () {
                reading = false;
                draw();
            });
        }

        function draw() {
            var lib = store.state.library;
            browse.hidden = !server && !(lib && (lib.order.length || lib.problems.length));
            pickBtn.classList.toggle('sm-btn-primary', browse.hidden);
            if (browse.hidden) { return; }
            var now = JSON.stringify(lib ? [lib.problems, lib.order.map(function (key) {
                var a = lib.byKey[key];
                return [key, a.name, a.emoji, tagsOf(a)];
            })] : null);
            var changed = now !== drawn;
            if (changed) {
                drawn = now;
                rows = lib ? lib.order.map(function (key, i) { return makeRow(lib.byKey[key], i); }) : [];
                put(list, rows.map(function (r) { return r.node; }));
                if (lib) { put(trouble, lib.problems.length ? [box('warning', SM.t('library.listProblem'), lib.problems.slice(0, 3))] : []); }
                marked = null;
            }
            filter(changed);
        }

        function makeRow(a, i) {
            var tags = tagsOf(a).map(function (word) { return el('span', { class: 'sm-lib-tag', text: word }); });
            var shot = null;
            if (server) {
                shot = el('span', { class: 'sm-lib-shot sm-lib-shot-small', 'aria-hidden': 'true' });
                picture(shot, 'file:' + a.key, function () { return SM.files.peek(a.key); });
            }
            return {
                key: a.key,
                words: plain(nameOf(a) + ' ' + a.key),
                node: el('div', {
                    class: 'sm-lib-item', role: 'option', id: 'sm-lib-item-' + i, 'aria-selected': 'false',
                    onclick: function () { choose(a.key); }
                }, [
                    shot,
                    el('span', { class: 'sm-lib-item-emoji', 'aria-hidden': 'true', text: a.emoji || '' }),
                    el('span', { class: 'sm-lib-item-name', text: nameOf(a), title: nameOf(a) }),
                    el('span', { class: 'sm-lib-item-id', text: a.key, title: a.key })
                ].concat(tags))
            };
        }

        function visible() { return rows.filter(function (r) { return !r.node.hidden; }); }

        function mark(row) {
            if (marked) {
                marked.node.classList.remove('sm-lib-item-on');
                marked.node.setAttribute('aria-selected', 'false');
            }
            marked = row || null;
            if (!marked) { search.removeAttribute('aria-activedescendant'); return; }
            marked.node.classList.add('sm-lib-item-on');
            marked.node.setAttribute('aria-selected', 'true');
            search.setAttribute('aria-activedescendant', marked.node.id);
            marked.node.scrollIntoView({ block: 'nearest' });
        }

        // afresh: new text or new rows, so Enter goes to the first match again
        function filter(afresh) {
            var words = plain(search.value).split(/[\s_]+/).filter(Boolean);
            rows.forEach(function (r) {
                r.node.hidden = !words.every(function (w) { return r.words.indexOf(w) >= 0; });
            });
            var left = visible();
            if (afresh) { mark(words.length ? left[0] : null); }
            list.hidden = !left.length;
            quiet.hidden = left.length > 0;
            if (!left.length) {
                quiet.textContent = rows.length ? SM.t('library.noMatch', { what: search.value.trim() })
                    : (store.state.library ? SM.t('library.noneYet') : (reading ? SM.t('library.reading') : ''));
            }
        }

        function onKey(e) {
            if (e.isComposing) { return; }
            var steps = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 };
            if (steps[e.key]) {
                e.preventDefault();
                var left = visible();
                var at = left.indexOf(marked);
                if (at < 0) { at = steps[e.key] > 0 ? 0 : left.length - 1; } else { at = util.clamp(at + steps[e.key], 0, left.length - 1); }
                mark(left[at]);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (marked) { choose(marked.key); }
            }
        }

        function choose(key) {
            if (busy) { return; }
            var a = store.state.library.byKey[key];
            if (!server) { askForShader(a); return; }
            busy = true;
            SM.files.openFromLibrary(key).then(function () {
                if (a.leftShader !== a.rightShader) { ui.toast(SM.t('library.twoFiles', { file: a.leftShader }), 'info'); }
            }, function (err) {
                busy = false;
                var text = err.status === 404
                    ? SM.t('library.fileGone', { file: a.leftShader, folder: SM.engine.paths.animations }) : why(err);
                complain(SM.t('library.openFailed', { name: nameOf(a), why: text }), err);
            });
        }

        // The entry is known from the config.yaml they picked, its .glsl is not.
        function askForShader(a) {
            wanted = a;
            put(needs, [box('info', null, [
                SM.t('library.giveFile', { name: nameOf(a), file: a.leftShader, folder: SM.engine.paths.animations })
            ], [
                ui.button({ icon: 'file', label: SM.t('library.giveFileButton', { file: a.leftShader }), kind: 'primary', small: true, onclick: function () { oneShader.click(); } })
            ])]);
            oneShader.click();
        }

        function takeShader() {
            var file = picked(oneShader)[0];
            var a = wanted;
            if (!file || !a) { return; }
            var sure = file.name === a.leftShader ? Promise.resolve(true) : ui.confirm({
                title: SM.t('library.otherFileTitle'),
                message: SM.t('library.otherFile', { name: nameOf(a), file: a.leftShader, picked: file.name }),
                ok: SM.t('library.otherFileOk')
            });
            sure.then(function (yes) {
                return yes ? file.text().then(function (text) {
                    store.open({
                        key: a.key, text: text, animation: a,
                        origin: { kind: 'files', file: a.leftShader, isNew: false, hash: null, link: null }
                    });
                }) : null;
            }).catch(function (err) { complain(SM.t('library.readFailed', { file: file.name }), err); });
        }

        function takeFiles() {
            var files = picked(anyFiles);
            if (!files.length) { return; }
            var before = store.state.library;
            SM.files.openFiles(files).then(function (result) {
                var now = store.state.library;
                result.notes.forEach(function (note) { ui.toast(note, result.opened ? 'info' : 'warning'); });
                if (!result.opened) {
                    if (!server && now !== before && now.order.length) {
                        ui.toast(count(now.order.length, 'library.found'), 'good');
                        search.focus();
                    } else if (!result.notes.length) {
                        ui.toast(SM.t('library.nothingToOpen'), 'warning');
                    }
                }
            }).catch(function (err) { complain(why(err), err); });
        }
    }

    // ---- name, emoji and id of a new animation, in the save and the download dialog
    // The same edits as in the right column, so both stay in step.

    // Capitals and spaces are what people type first, so fix those as they go.
    function tidyId(input) {
        var at = input.selectionStart;
        var id = input.value.toLowerCase().replace(/[\s-]/g, '_');
        if (id !== input.value) {
            input.value = id;
            input.setSelectionRange(at, at);
        }
        return id;
    }

    // "Lulu's ring" -> lulus_ring, or null when the id in use already says as much
    function idFromName(name, key) {
        var id = plain(name || '').replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
        if (!id || key.indexOf(id) >= 0 || SM.config.validateKey(id)) { return null; }
        return SM.files.freeKey(id);
    }

    function identity(onEnter) {
        var offered = null;
        var name = ui.text({ label: SM.t('library.name'), onInput: function (v) { actions.setAnimationField('name', v); } });
        var emoji = ui.text({
            label: SM.t('library.emoji'), help: SM.t('library.emojiHelp'),
            onInput: function (v) { actions.setAnimationField('emoji', v); }
        });
        var id = ui.text({
            label: SM.t('library.id'), mono: true,
            onInput: function () { actions.setAnimationField('key', tidyId(id.input)); }
        });
        var offer = ui.button({
            label: SM.t('library.useId'), small: true,
            onclick: function () {
                actions.setAnimationField('key', offered);
                id.input.focus();
            }
        });
        id.appendChild(offer);
        emoji.classList.add('sm-lib-emoji-row');

        var node = el('fieldset', { class: 'sm-lib-fields' }, [name, emoji, id, hint(SM.t('library.idHint'))]);
        node.addEventListener('keydown', function (e) {
            if (e.key !== 'Enter' || e.isComposing || e.target.tagName.toLowerCase() !== 'input') { return; }
            e.preventDefault();
            if (onEnter) { onEnter(); }
        });
        node.sync = function () {
            var a = store.state.doc.animation;
            name.setValue(a.name || '');
            emoji.setValue(a.emoji || '');
            id.setValue(a.key);
            offered = idFromName(a.name, a.key);
            offer.hidden = !offered;
            if (offered) { relabel(offer, SM.t('library.useId', { id: offered })); }
        };
        node.focusName = function () {
            name.input.focus();
            name.input.select();
        };
        // now, because a field with the cursor in it is left alone, and the dialog
        // puts the cursor in the first one as soon as it opens
        node.sync();
        return node;
    }

    // ---- what the save and the download dialog both say
    function problemsOf(plan) {
        var a = store.state.doc.animation;
        return plan.isNew && !(a.name || '').trim() ? plan.problems.concat(SM.t('library.noName')) : plan.problems;
    }

    // The problems, with a way to the line when the code is what is wrong.
    function problemBox(level, heading, problems, me) {
        var compile = store.state.compile;
        var bad = store.state.lints.filter(function (l) { return l.level === 'error'; })[0];
        var where = compile.ok ? bad : compile.errors[0];
        return box(level, heading, problems, compile.ok && !bad ? [] : [
            ui.button({
                label: SM.t('library.showMe'), small: true,
                onclick: function () {
                    me.close();
                    store.emit('showError', where || null);
                }
            })
        ]);
    }

    // A layer somebody is still typing in is not part of the text yet.
    function unfinishedBoxes() {
        return ui.code.unfinished().map(function (name) {
            return box('warning', null, [SM.t('code.waiting', { name: name })], []);
        });
    }

    // Pictures and videos are not part of a save, so say which ones it needs.
    function extraFiles(animation) {
        return [['image', SM.engine.paths.images], ['video', SM.engine.paths.video]].map(function (pair) {
            var names = animation.resources.filter(function (r) { return r.type === pair[0] && r.file; })
                .map(function (r) { return r.file; });
            return names.length ? SM.t('library.usesFiles', { files: names.join(', '), folder: pair[1] }) : null;
        }).filter(Boolean);
    }

    // ---- save, into the engine folder
    function canSave() {
        var server = store.state.server;
        return store.state.mode === 'server' && !!server && server.layout !== 'none' && server.hasConfig !== false;
    }

    function diffBox(diff) {
        var lines = [];
        function add(sign, text) {
            if (text === undefined || text === null) { return; }
            String(text).split('\n').forEach(function (line) { lines.push({ sign: sign, text: line }); });
        }
        diff.forEach(function (d) {
            if (d.kind !== 'add') { add('-', d.before); }
            if (d.kind !== 'remove') { add('+', d.after); }
        });
        var node = el('pre', { class: 'sm-lib-mono', tabindex: '0', 'aria-label': SM.t('library.diffLabel') },
            lines.slice(0, DIFF_LINES).map(function (l) {
                return el('span', { class: l.sign === '+' ? 'sm-lib-add' : 'sm-lib-gone', text: l.sign + ' ' + l.text });
            }));
        if (lines.length > DIFF_LINES) {
            node.appendChild(el('span', { class: 'sm-hint', text: SM.t('library.moreLines', { n: lines.length - DIFF_LINES }) }));
        }
        return node;
    }

    function fileLine(path, what) {
        return el('div', { class: 'sm-lib-file' }, [
            ui.icon('file'), el('span', { class: 'sm-lib-path', text: path }), el('span', { class: 'sm-hint', text: what })
        ]);
    }

    library.showSave = function () {
        if (!store.state.doc || shown.save || shown.welcome) { return; }
        if (!canSave()) { exportDialog(store.state.mode === 'server' ? SM.t('library.noEngine') : null); return; }
        if (!store.state.library) {
            // config.yaml could not be read when the page started, so look once more
            SM.files.loadLibrary().then(library.showSave, function (err) {
                exportDialog(SM.t('library.noConfig', { why: why(err) }));
            });
            return;
        }

        var phase = 'plan';     // then 'busy' while it writes, then 'done'
        var plan = null;
        var problems = [];
        var blocked = false;    // the last try hit a file that is there already
        var ticked = false;     // yes, change the file behind the link
        var drawn = null;       // what the plan on screen was made from

        var fields = identity(function () { save({}); });
        fields.hidden = !store.state.doc.origin.isNew;
        var noteSlot = slot(), planSlot = slot(), linkSlot = slot(), problemSlot = slot(), troubleSlot = slot();
        var body = stack([noteSlot, fields, planSlot, linkSlot, problemSlot, troubleSlot]);

        var copyBtn = ui.button({ icon: 'copy', label: SM.t('library.saveAsNew'), kind: 'ghost', title: SM.t('library.saveAsNewHint'), onclick: saveAsNew });
        var cancelBtn = ui.button({ label: SM.t('common.cancel'), kind: 'ghost', onclick: function () { me.close(); } });
        var saveBtn = ui.button({ icon: 'save', label: SM.t('library.save'), kind: 'primary', onclick: function () { save({}); } });
        var bar = el('div', { class: 'sm-dialog-actions' }, [copyBtn, cancelBtn, saveBtn]);
        copyBtn.classList.add('sm-lib-left');

        var me = popup('save', { title: SM.t('library.saveTitle'), body: body, wide: true });
        me.el.appendChild(bar);
        me.listen('doc', function () { clearTrouble(); refresh(); });
        me.listen('compile', refresh);
        me.listen('lints', refresh);
        me.listen('library', refresh);
        refresh();
        if (plan.isNew) {
            fields.focusName();
        } else if (plan.link) {
            linkSlot.querySelector('input').focus();
        } else {
            (saveBtn.disabled ? cancelBtn : saveBtn).focus();
        }

        function clearTrouble() {
            blocked = false;
            put(troubleSlot, []);
        }

        function refresh() {
            if (phase !== 'plan' || !store.state.doc) { return; }
            plan = SM.files.planSave();
            problems = problemsOf(plan);
            fields.hidden = !plan.isNew;
            if (plan.isNew) { fields.sync(); }
            copyBtn.hidden = plan.isNew;
            saveBtn.disabled = blocked || problems.length > 0 || (!!plan.link && !ticked);

            var d = store.state.doc;
            var same = !plan.isNew && d.origin.kind !== 'files' && !!d.saved && d.saved.text === d.text;
            var diff = plan.block ? plan.block.diff : [];
            var now = JSON.stringify([plan.file, plan.isNew, blocked, plan.link, same, plan.block && plan.block.isNew, diff, problems,
                ui.code.unfinished()]);
            if (now === drawn) { return; }
            drawn = now;

            put(planSlot, [
                title(SM.t('library.writes')),
                el('p', { class: 'sm-hint sm-lib-wrap', text: SM.t('library.writesIn', { folder: store.state.server.root }) }),
                fileLine(SM.engine.paths.animations + '/' + plan.file, SM.t(plan.isNew ? (blocked ? 'library.fileThere' : 'library.fileNew')
                    : (d.origin.kind === 'files' ? 'library.filePicked' : (same ? 'library.fileSame' : 'library.fileChanged')))),
                plan.block ? fileLine(SM.engine.paths.config, plan.block.isNew ? SM.t('library.entryNew')
                    : (diff.length ? count(diff.length, 'library.entryLines') : SM.t('library.fileSame'))) : null,
                diff.length ? diffBox(diff) : null,
                same && plan.block && !diff.length ? hint(SM.t('library.nothingChanged')) : null
            ]);
            put(linkSlot, plan.link ? [
                box('warning', null, [SM.t('files.isLink', { file: plan.file, target: plan.link })], [ui.toggle({
                    label: SM.t('library.linkTick', { target: plan.link }), value: ticked,
                    onChange: function (yes) { ticked = yes; refresh(); }
                })])
            ] : []);
            put(problemSlot, unfinishedBoxes().concat(
                problems.length ? [problemBox('error', SM.t('library.notReady'), problems, me)] : []));
        }

        function setBusy(on) {
            fields.disabled = on;
            copyBtn.disabled = on;
            relabel(saveBtn, SM.t(on ? 'library.saving' : 'library.save'));
            if (on) { saveBtn.disabled = true; }
        }

        function saveAsNew() {
            me.stay = true;
            SM.files.startCopy();
            me.stay = false;
            ticked = false;
            put(noteSlot, []);
            refresh();
            fields.focusName();
        }

        // opts = {overwrite, allowLink}, what the person said yes to after a first try
        function save(opts) {
            if (phase !== 'plan') { return; }
            refresh();
            if (problems.length || (plan.link && !ticked)) { return; }
            put(noteSlot, []);
            clearTrouble();
            phase = 'busy';
            setBusy(true);
            var written = false;
            var off = store.on('saved', function () { written = true; });
            SM.files.commitSave(plan, { allowLink: ticked || !!opts.allowLink, overwrite: !!opts.overwrite }).then(function () {
                off();
                done();
            }, function (err) {
                off();
                // both files are written and only reading the list again failed
                if (written) { done(); return; }
                failed(err, opts);
            });
        }

        function failed(err, opts) {
            var oops = SM.t(err.shaderSaved ? 'files.savedShaderOnly' : 'library.notSaved');
            function again(label, more) {
                return ui.button({ label: SM.t(label), kind: 'danger', small: true, onclick: function () { save(Object.assign({}, opts, more)); } });
            }
            if (err.code === 'configChanged') {
                // somebody else wrote config.yaml: read it again and show what changes now
                SM.files.loadLibrary().then(function () {
                    ready();
                    say(noteSlot, 'info', oops, [SM.t('files.configChanged')]);
                }, function (e) {
                    ready();
                    say(troubleSlot, 'error', oops, [why(err), why(e)]);
                });
            } else if (err.code === 'link') {
                // a yes only helps for the .glsl (its answer has a status), and only once.
                // When config.yaml is the link, commitSave has no way to say yes.
                var help = err.status && !ticked && !opts.allowLink;
                ready();
                say(troubleSlot, 'error', oops, [why(err)], help ? [again('library.writeLink', { allowLink: true })] : []);
            } else if (err.code !== 'otherFolder' && (err.code === 'exists' || err.status === 409)) {
                // a file they never opened is in the way, or theirs changed behind their back
                var taken = plan.isNew || !store.state.doc.origin.hash;
                blocked = true;
                ready();
                say(troubleSlot, 'error', SM.t(taken ? 'files.fileTaken' : 'files.changedOnDisk', { file: plan.file }), [
                    SM.t(plan.isNew ? 'library.existsHint' : 'library.changedHint')
                ], [again('library.writeOver', { overwrite: true })]);
            } else {
                ready();
                say(troubleSlot, 'error', oops, [why(err)]);
            }
        }

        function ready() {
            phase = 'plan';
            setBusy(false);
            refresh();
        }

        // In the dialog with the keyboard on it, or as a toast when they closed it meanwhile.
        function say(where, level, heading, lines, buttons) {
            if (!me.alive) { ui.toast([heading].concat(lines).join(' '), level); return; }
            var node = box(level, heading, lines, buttons);
            put(where, [node]);
            node.focus();
        }

        function done() {
            var a = plan.animation;
            phase = 'done';
            ui.toast(SM.t('library.savedToast', { name: nameOf(a) }), 'good');
            if (!me.alive) { return; }
            me.setTitle(SM.t('library.doneTitle'));
            put(body, [
                el('p', { text: SM.t('library.doneLead', { name: nameOf(a) }) }),
                title(SM.t('library.next')),
                bullets([SM.t('library.nextCopy', { file: plan.file })].concat(extraFiles(a), [
                    SM.t('library.nextReload'),
                    SM.t('library.nextPick', { name: nameOf(a) })
                ])),
                hint(SM.t('library.backups'))
            ]);
            var ok = ui.button({ label: SM.t('library.done'), kind: 'primary', onclick: me.close });
            put(bar, [ok]);
            ok.focus();
        }
    };

    // ---- download, works everywhere
    library.showExport = function () { exportDialog(null); };

    // Copies the text of a node. Gives false when the person has to press the keys.
    function copyFrom(node) {
        function byHand() {
            var range = document.createRange();
            range.selectNodeContents(node);
            var selection = root.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            try { return document.execCommand('copy'); } catch (e) { return false; }
        }
        var board = root.navigator && root.navigator.clipboard;
        if (!board || !board.writeText) { return Promise.resolve(byHand()); }
        return board.writeText(node.textContent).then(function () { return true; }, byHand);
    }

    function exportDialog(note) {
        if (!store.state.doc || shown.download || shown.welcome) { return; }
        var taken = {};         // what they have on their side by now
        var drawn = null;

        var fields = identity();
        fields.hidden = !store.state.doc.origin.isNew;
        var problemSlot = slot(), whereSlot = slot();
        var entryBox = el('pre', { class: 'sm-lib-mono sm-lib-entry', tabindex: '0', 'aria-label': SM.t('library.entryLabel') });
        var copyBtn = ui.button({ icon: 'copy', label: SM.t('library.copyEntry'), onclick: copyEntry });
        var shaderRow = fileRow('shader', SM.t('library.shaderFile'), function () { return store.state.doc.text; });
        var entryRow = fileRow('entry', SM.t('library.entryFile'), function () { return SM.files.entryText(); }, copyBtn);
        var configRow = fileRow('entry', SM.t('library.configFile'), function () { return SM.files.updatedConfigText(); });

        var me = popup('download', {
            title: SM.t('library.exportTitle'), wide: true,
            body: stack([
                note ? box('info', null, [note]) : null,
                fields,
                el('p', { text: SM.t('library.exportLead') }),
                problemSlot,
                el('div', { class: 'sm-lib-rows' }, [shaderRow, entryRow, configRow]),
                entryBox,
                title(SM.t('library.where')),
                whereSlot
            ]),
            actions: [{ label: SM.t('common.close') }]
        });
        me.listen('doc', function () {
            // the files they have are from before this change
            taken = {};
            [shaderRow, entryRow, configRow].forEach(function (r) { r.setTaken(false); });
            refresh();
        });
        me.listen('compile', refresh);
        me.listen('lints', refresh);
        me.listen('library', refresh);
        refresh();
        if (store.state.doc.origin.isNew) { fields.focusName(); } else { shaderRow.button.focus(); }

        // half: which half of the animation is safe once they have this file
        function fileRow(half, what, textOf, extra) {
            var path = el('span', { class: 'sm-lib-path' });
            var button = ui.button({
                icon: 'download', label: SM.t('library.download'), kind: 'primary',
                onclick: function () {
                    // a plain text type makes some browsers add .txt to the name
                    SM.files.download(path.textContent, textOf(), 'application/octet-stream');
                    row.setTaken(true);
                    took(half);
                }
            });
            var row = el('div', { class: 'sm-lib-get' }, [
                el('span', { class: 'sm-lib-get-text' }, [path, el('span', { class: 'sm-hint', text: what })]), extra, button
            ]);
            row.button = button;
            row.setName = function (file) {
                path.textContent = file;
                button.title = SM.t('library.downloadWhat', { file: file });
            };
            row.setTaken = function (yes) {
                button.classList.toggle('sm-btn-on', yes);
                button.classList.toggle('sm-btn-primary', !yes);
                relabel(button, SM.t(yes ? 'library.downloaded' : 'library.download'));
            };
            return row;
        }

        // It counts as saved once both halves are on their side. A half that
        // didn't change since the last save is there already.
        function took(half) {
            var d = store.state.doc;
            taken[half] = true;
            if ((taken.shader || (d.saved && d.saved.text === d.text)) &&
                (taken.entry || (d.saved && util.deepEqual(d.saved.animation, d.animation)))) {
                store.markSaved(d.origin);
                SM.files.clearWorkingCopy();
            }
        }

        function copyEntry() {
            copyFrom(entryBox).then(function (ok) {
                ui.toast(SM.t(ok ? 'library.copied' : 'library.copyByHand'), ok ? 'good' : 'warning');
                if (ok) { took('entry'); }
            });
        }

        function refresh() {
            var d = store.state.doc;
            if (!d) { return; }
            if (!fields.hidden) { fields.sync(); }
            var plan = SM.files.planSave();
            var problems = problemsOf(plan);
            var entry = SM.files.entryText();
            var whole = SM.files.updatedConfigText() !== null;
            var names = SM.files.exportNames();
            var now = JSON.stringify([names, problems, entry, whole, ui.code.unfinished()]);
            if (now === drawn) { return; }
            drawn = now;

            shaderRow.setName(names.shader);
            entryRow.setName(names.entry);
            configRow.setName(SM.engine.paths.config);
            configRow.hidden = !whole;
            entryBox.textContent = entry;
            put(problemSlot, unfinishedBoxes().concat(
                problems.length ? [problemBox('warning', SM.t('library.exportProblems'), problems, me)] : []));
            put(whereSlot, [bullets([
                SM.t('library.whereShader', { file: names.shader, folder: SM.engine.paths.animations }),
                SM.t('library.whereEntry', { key: d.animation.key })
            ].concat(whole ? SM.t('library.whereConfig') : [], extraFiles(d.animation), SM.t('library.whereReload')))]);
        }
    }

    // ---- help
    library.showHelp = function () {
        if (shown.help) { return; }
        function part(heading, children) {
            return el('section', { class: 'sm-lib-part' }, [title(SM.t(heading))].concat(children));
        }
        function text(key) { return el('p', { text: SM.t(key) }); }
        function list(keys) { return bullets(keys.map(function (key) { return SM.t(key); })); }
        function key(name) {
            return el('li', {}, [el('kbd', { class: 'sm-lib-key', text: SM.t(name) }), ' ' + SM.t(name + 'What')]);
        }
        popup('help', {
            title: SM.t('library.howItWorks'), wide: true,
            body: el('div', { class: 'sm-lib-help' }, [
                part('library.helpViews', [
                    list(['library.helpViewFins', 'library.helpViewLayers', 'library.helpViewCode']),
                    text('library.helpViewAll')
                ]),
                part('library.helpFirst', [
                    list(['library.helpFirstNew', 'library.helpFirstSliders', 'library.helpFirstTry', 'library.helpFirstSave'])
                ]),
                part('library.helpFollows', [text('library.helpFollowsText')]),
                part('library.helpSuit', [text('library.helpSuitText')]),
                part('library.helpFins', [text('library.helpFinsText')]),
                part('library.helpKeys', [
                    el('ul', { class: 'sm-lib-keys' }, ['library.keyBoop', 'library.keyPlay', 'library.keyUndo', 'library.keySave'].map(key))
                ]),
                part('library.helpLimits', [list(['library.helpLimitSpeed', 'library.helpLimitHand'])]),
                part('library.helpWords', [
                    text('library.helpWordsText'),
                    el('ul', { class: 'sm-lib-keys' }, ['library.wordUv', 'library.wordR', 'library.wordCol', 'library.wordColours',
                        'library.wordTime', 'library.wordSound', 'library.wordBeat'].map(key)),
                    text('library.wordsExample'),
                    el('code', { class: 'sm-lib-example', text: 'col += mainColor * fill(sdHexagon(uv, 0.2 + 0.1 * bass), aa);' })
                ])
            ]),
            actions: [{ label: SM.t('library.gotIt'), kind: 'primary' }]
        });
    };
})(typeof window !== 'undefined' ? window : globalThis);
