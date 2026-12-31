// The DOM checks of test_editor.js, second part: marks, scrolling, big files.
// Loaded by test_editor.js.
'use strict';

const T = require('./test_editor.js');
const ok = T.ok, eq = T.eq, group = T.group, editor = T.editor, fake = T.fake;
const key = function (name, extra) { return fake.makeEvent('keydown', Object.assign({ key: name }, extra || {})); };

function has(el, cls) { return el.nodeType === 1 && el.className.split(' ').indexOf(cls) >= 0; }
function findAll(root, cls) {
    var out = [];
    (function walk(n) {
        if (has(n, cls)) { out.push(n); }
        n.childNodes.forEach(walk);
    })(root);
    return out;
}
function find(root, cls) { return findAll(root, cls)[0] || null; }

function setup(options, pageOptions) {
    var page = fake.makePage(pageOptions);
    var ed = editor.create(page.host, options);
    var log = [];
    ed.onChange(function (text) { log.push(['change', text]); });
    var s = {
        page: page, ed: ed, log: log, ta: ed.textarea, wrap: ed.element,
        scroller: find(page.host, 'sm-ed-scroll'),
        mirror: find(page.host, 'sm-ed-mirror'),
        nums: find(page.host, 'sm-ed-nums'),
        live: find(page.host, 'sm-ed-live'),
        frame: function () { return page.win._frame(); },
        rows: function () { return s.mirror.childNodes; },
        cells: function () { return findAll(page.host, 'sm-ed-mark'); },
        said: function () { return s.live.childNodes.map(function (n) { return n.textContent; }); },
        caretAt: function (line, col) {
            var lines = s.ta.value.split('\n'), pos = 0;
            for (var i = 0; i < line - 1; i++) { pos += lines[i].length + 1; }
            s.ta.setSelectionRange(pos + col, pos + col);
        },
        press: function (name, extra) {
            var e = key(name, extra);
            s.ta.dispatchEvent(e);
            return e;
        },
        // is line n (1 based) fully inside the scroller's box
        visible: function (n) {
            var r = s.rows()[n - 1].getBoundingClientRect(), v = s.scroller.getBoundingClientRect();
            return r.top >= v.top && r.bottom <= v.top + s.scroller.clientHeight;
        }
    };
    return s;
}

function sample(n) {
    var lines = [];
    for (var i = 1; i <= n; i++) {
        lines.push(i % 10 === 1 ? '    // ---- part ' + i : '    float v' + i + ' = ' + i + '.0 * iTime;');
    }
    return lines.join('\n');
}
function painted(row) { return row.childNodes.some(function (c) { return c.nodeType === 1; }); }
function topOf(n) { return 'calc(var(--sm-ed-pad, 8px) + var(--sm-ed-lh, 20px) * ' + (n - 1) + ')'; }

// ---------------------------------------------------------------- marks
group('marks', function () {
    var s = setup();
    s.ed.setValue(sample(20));
    s.frame();
    s.ed.setMarks([
        { line: 7, level: 'warning', message: 'hmm' },
        { line: 3, level: 'error', message: 'bad thing' }
    ]);
    var cells = s.cells();
    eq(cells.length, 2);
    ok(has(cells[0], 'sm-ed-mark-error') && has(cells[1], 'sm-ed-mark-warning'), 'drawn in line order');
    eq(cells[0].style.top, topOf(3));
    eq(cells[1].style.top, topOf(7));
    var dot = cells[0].childNodes[0], note = cells[0].childNodes[1];
    eq(dot.tagName, 'BUTTON');
    eq(dot.getAttribute('type'), 'button');
    eq(dot.getAttribute('aria-label'), 'line 3: bad thing');
    ok(has(note, 'sm-ed-note'), 'the message box comes right after the dot');
    eq(note.childNodes.length, 1);
    ok(has(note.firstChild, 'sm-ed-note-error'));
    eq(note.textContent, 'bad thing');
    ok(has(s.rows()[2], 'sm-ed-line-error'), 'the line is tinted');
    ok(has(s.rows()[6], 'sm-ed-line-warning'));
    ok(!has(s.rows()[3], 'sm-ed-line-error'));
    eq(s.said(), ['line 3: bad thing', 'line 7: hmm']);
    eq(s.rows().length, 20, 'no line was added for the boxes');
    ok(find(s.page.host, 'sm-ed-body').childNodes.length === 2, 'nothing was put between the text layers');

    // several marks on one line share one box, the worst level wins
    s.ed.setMarks([
        { line: 11, level: 'info', message: 'first' },
        { line: 11, level: 'error', message: 'second' },
        { line: 11, level: 'warning', message: 'third' }
    ]);
    cells = s.cells();
    eq(cells.length, 1);
    ok(has(cells[0], 'sm-ed-mark-error'));
    eq(cells[0].childNodes[1].childNodes.map(function (n) { return n.className + '=' + n.textContent; }),
        ['sm-ed-note-item sm-ed-note-info=first', 'sm-ed-note-item sm-ed-note-error=second', 'sm-ed-note-item sm-ed-note-warning=third']);
    eq(cells[0].childNodes[0].getAttribute('aria-label'), 'line 11: first line 11: second line 11: third');
    ok(has(s.rows()[10], 'sm-ed-line-error') && has(s.rows()[10], 'sm-ed-line-marker'), 'a marker line can be tinted too');
    ok(!has(s.rows()[2], 'sm-ed-line-error'), 'old tints are gone');
    eq(s.said(), ['line 11: first', 'line 11: second', 'line 11: third']);

    // odd input
    s.ed.setMarks([
        { line: 2, level: 'loud', message: 'what' }, { line: 0, level: 'error', message: 'no' },
        { line: 99, level: 'error', message: 'far' }, { line: 'x', level: 'error', message: 'no' }, null,
        { line: 4.9, level: 'warning' }
    ]);
    cells = s.cells();
    eq(cells.length, 2, 'only lines that exist are drawn');
    ok(has(cells[0], 'sm-ed-mark-info'), 'an unknown level is a note');
    eq(cells[1].style.top, topOf(4));
    eq(s.said(), ['line 2: what', 'line 4: ']);

    // first line number
    s.ed.setMarks([{ line: 3, level: 'error', message: 'bad thing' }]);
    s.ed.setFirstLine(120);
    eq(s.nums.textContent.split('\n').slice(0, 3), ['120', '121', '122']);
    eq(s.nums.textContent.split('\n').length, 20);
    eq(s.cells()[0].childNodes[0].getAttribute('aria-label'), 'line 122: bad thing');
    eq(s.cells()[0].style.top, topOf(3), 'the place follows the editor line, the words the file line');
    eq(s.said(), ['line 122: bad thing']);
    s.ed.setFirstLine(0);
    eq(s.nums.textContent.split('\n')[0], '1', 'a first line below 1 is 1');
    s.ed.setFirstLine(1);

    // the same marks again: the screen reader lines are left alone
    var node = s.live.firstChild;
    s.ed.setMarks([{ line: 3, level: 'error', message: 'bad thing' }, { line: 5, level: 'info', message: 'fyi' }]);
    ok(s.live.firstChild === node, 'a line that did not change is not read out again');
    eq(s.said(), ['line 3: bad thing', 'line 5: fyi']);

    s.ed.setMarks([]);
    eq(s.cells().length, 0);
    eq(s.said(), []);
    ok(s.rows().every(function (r) { return !/sm-ed-line-(error|warning|info)/.test(r.className); }));
    s.ed.setMarks(undefined);
    eq(s.cells().length, 0);
    eq(s.log, []);
});

group('marks follow the lines while a person types', function () {
    var s = setup();
    s.ed.setValue(sample(20));
    s.ed.setMarks([{ line: 5, level: 'error', message: 'e' }, { line: 9, level: 'warning', message: 'w' }]);
    s.frame();
    s.ta.focus();
    s.caretAt(2, 0);
    s.ta._type('\n');
    s.frame();
    eq(s.cells().map(function (c) { return c.style.top; }), [topOf(6), topOf(10)]);
    ok(has(s.rows()[5], 'sm-ed-line-error') && !has(s.rows()[4], 'sm-ed-line-error'));
    ok(has(s.rows()[9], 'sm-ed-line-warning'));
    eq(s.said(), ['line 5: e', 'line 9: w'], 'not read out again just for moving');

    // typing on the marked line keeps the mark where it is
    s.caretAt(6, 3);
    var cell = s.cells()[0];
    s.ta._type('q');
    s.frame();
    ok(s.cells()[0] === cell, 'no redraw needed');
    ok(has(s.rows()[5], 'sm-ed-line-error'));

    // the marked line is cut out: its mark goes
    var v = s.ta.value, a = v.split('\n').slice(0, 5).join('\n').length;
    var b = v.split('\n').slice(0, 6).join('\n').length;
    s.ta.setSelectionRange(a, b);
    s.ta._type('');
    s.frame();
    eq(s.cells().map(function (c) { return c.style.top; }), [topOf(9)]);
    ok(!s.rows().some(function (r) { return has(r, 'sm-ed-line-error'); }));
    ok(has(s.rows()[8], 'sm-ed-line-warning'));

    // setValue does not move the marks: the page sends new ones with a new text
    s.ed.setValue('a\nb\nc\nd\ne\nf\ng\nh\ni\nj', { keepScroll: true });
    eq(s.cells().map(function (c) { return c.style.top; }), [topOf(9)]);
    ok(has(s.rows()[8], 'sm-ed-line-warning'));
    s.ed.setValue('a\nb');
    eq(s.cells().length, 0, 'a mark past the end is not drawn');
    s.ed.setValue('a\nb\nc\nd\ne\nf\ng\nh\ni\nj');
    eq(s.cells().length, 1, 'and comes back with its line');
});

group('messages and the caret', function () {
    var s = setup();
    s.ed.setValue(sample(20));
    s.ed.setMarks([{ line: 3, level: 'error', message: 'e' }, { line: 8, level: 'warning', message: 'w' }]);
    s.frame();
    var err = s.cells()[0], warn = s.cells()[1];
    ok(!has(warn, 'sm-ed-mark-caret'));
    s.ta.focus();
    s.caretAt(8, 2);
    s.frame();
    ok(has(warn, 'sm-ed-mark-caret'), 'the caret on a warning line shows its message');
    ok(!has(err, 'sm-ed-mark-caret') && !has(err, 'sm-ed-mark-dim'));
    s.caretAt(4, 0);
    s.ta.dispatchEvent(fake.makeEvent('mouseup'));
    s.frame();
    ok(has(err, 'sm-ed-mark-dim'), 'an error box fades while the caret is on the line it covers');
    ok(!has(warn, 'sm-ed-mark-caret'));
    s.caretAt(5, 0);
    s.press('ArrowDown');
    s.frame();
    ok(!has(err, 'sm-ed-mark-dim'));
    s.caretAt(3, 0);
    s.press('ArrowUp');
    s.frame();
    ok(has(err, 'sm-ed-mark-caret') && !has(err, 'sm-ed-mark-dim'));
    s.ta.blur();
    s.frame();
    ok(!has(err, 'sm-ed-mark-caret'), 'no caret, no caret message');

    // the caret moved without a key or the mouse (a touch handle, a menu)
    s.ta.focus();
    s.frame();
    s.caretAt(8, 0);
    ok(!has(warn, 'sm-ed-mark-caret'));
    s.page.doc.dispatchEvent(fake.makeEvent('selectionchange', { bubbles: false }));
    ok(s.page.win._framesWaiting() > 0, 'a selection change asks for a look');
    s.frame();
    ok(has(warn, 'sm-ed-mark-caret'), 'and the message follows');
    s.ta.blur();
    s.frame();
    s.page.doc.dispatchEvent(fake.makeEvent('selectionchange', { bubbles: false }));
    eq(s.page.win._framesWaiting(), 0, 'a selection change somewhere else in the page costs nothing');

    // a click on the dot goes to the code of that line
    s.cells()[1].childNodes[0].dispatchEvent(fake.makeEvent('click'));
    ok(s.page.doc.activeElement === s.ta, 'the code has the focus');
    eq(s.ed.getCaret(), { line: 8, column: 4 });
    s.frame();
    ok(has(s.cells()[1], 'sm-ed-mark-caret'));

    // a press on the line numbers keeps the focus in the code, a press on a dot is let through
    var gutter = find(s.page.host, 'sm-ed-gutter');
    var down = fake.makeEvent('mousedown');
    s.nums.dispatchEvent(down);
    ok(down.defaultPrevented);
    down = fake.makeEvent('mousedown');
    s.cells()[0].childNodes[0].dispatchEvent(down);
    ok(!down.defaultPrevented);
    ok(gutter.childNodes.length === 2);
});

// ---------------------------------------------------------------- scrolling
group('reveal', function () {
    var s = setup();
    s.ed.setValue(sample(200));
    s.frame();
    s.ed.reveal(5);
    eq(s.scroller.scrollTop, 0, 'a line on screen does not move the view');
    eq(s.ed.getCaret(), { line: 5, column: 4 }, 'the caret goes to the code of the line');
    s.ed.reveal(150);
    ok(s.visible(150), 'line 150 is on screen');
    ok(s.scroller.scrollTop > 2000);
    eq(s.ed.getCaret(), { line: 150, column: 4 });
    ok(s.page.doc.activeElement !== s.ta, 'reveal does not take the focus');
    s.frame();
    ok(painted(s.rows()[149]), 'and coloured');
    s.ed.reveal(1);
    eq(s.scroller.scrollTop, 0);
    s.ed.reveal(9999);
    ok(s.visible(200), 'a line past the end shows the last one');
    s.ed.reveal(-5);
    ok(s.visible(1));
    s.ed.reveal('x');
    ok(s.visible(1));
    eq(s.log, []);

    // an editor that has no size yet remembers the line
    var h = setup(null, { size: { w: 600, h: 0 } });
    h.ed.setValue(sample(300));
    h.frame();
    ok(painted(h.rows()[0]) && painted(h.rows()[199]), 'without a size the start of the text is coloured');
    ok(!painted(h.rows()[250]));
    h.ed.reveal(150);
    eq(h.scroller.scrollTop, 0);
    h.page.layout.view.h = 300;
    h.page.win._resize();
    h.frame();
    ok(h.visible(150), 'shown once the editor has a size');
});

group('the view follows the caret', function () {
    var s = setup();
    var lines = sample(200).split('\n');
    lines[99] = '    float wide = ' + new Array(60).join('1.0 + ') + '1.0;';
    s.ed.setValue(lines.join('\n'));
    s.frame();
    s.ta.focus();

    // an arrow key that takes the caret off screen
    s.caretAt(15, 0);
    s.press('ArrowDown');
    s.caretAt(16, 0);                    // what the browser does after the key
    s.frame();
    ok(s.visible(16), 'down past the bottom edge');
    var top = s.scroller.scrollTop;
    ok(top > 0 && top <= 40, 'by just enough: ' + top);
    s.press('ArrowUp', { ctrlKey: true });
    s.caretAt(1, 0);
    s.frame();
    eq(s.scroller.scrollTop, 0, 'back to the very top, padding included');

    // keys that do not move the caret leave the view alone
    s.caretAt(150, 0);
    s.frame();
    eq(s.scroller.scrollTop, 0, 'a caret set from outside is not chased');
    s.press('c', { ctrlKey: true });
    s.press('F5');
    s.frame();
    eq(s.scroller.scrollTop, 0, 'copy does not jump to the caret');
    s.press('a', { ctrlKey: true });
    s.ta.setSelectionRange(0, s.ta.value.length);
    s.frame();
    eq(s.scroller.scrollTop, 0, 'select all does not jump to the end');

    // typing does
    s.caretAt(150, 4);
    s.ta._type('x');
    s.frame();
    ok(s.visible(150), 'typing brings the caret into view');

    // sideways on a long line
    s.caretAt(100, 300);
    s.press('End');
    s.caretAt(100, lines[99].length);
    s.frame();
    var L = s.page.layout, view = s.scroller.getBoundingClientRect();
    var x = s.rows()[99].getBoundingClientRect().left + L.pad + lines[99].length * L.ch;
    ok(s.scroller.scrollLeft > 0, 'scrolled to the right');
    ok(x <= view.left + L.view.w - 20 && x > view.left + L.view.w - 60, 'the caret sits just inside the right edge: ' + (x - view.left));
    s.press('ArrowLeft');
    s.caretAt(100, 150);
    s.frame();
    x = s.rows()[99].getBoundingClientRect().left + L.pad + 150 * L.ch;
    ok(x >= view.left + L.gutter + L.pad, 'not hidden under the gutter: ' + (x - view.left));
    s.press('Home');
    s.caretAt(100, 0);
    s.frame();
    eq(s.scroller.scrollLeft, 0, 'the start of the line shows the padding again');

    // setCaret shows its place, also without the focus
    s.ta.blur();
    s.ed.setCaret(180, 2);
    s.frame();
    ok(s.visible(180));
    eq(s.ed.getCaret(), { line: 180, column: 2 });
    s.ed.setCaret(9999, 9999);
    eq(s.ed.getCaret(), { line: 200, column: lines[199].length });
    s.ed.setCaret(0, -3);
    eq(s.ed.getCaret(), { line: 1, column: 0 });
});

group('a big paste is coloured where the caret lands, in the same frame', function () {
    var s = setup();
    s.ed.setValue(sample(300));
    s.frame();
    s.ta.focus();
    s.ta.setSelectionRange(s.ta.value.length, s.ta.value.length);
    s.ta._type('\n' + sample(200));
    eq(s.rows().length, 500);
    ok(!painted(s.rows()[498]), 'more than a few lines wait for the frame');
    s.page.win._frameOnce();
    ok(s.visible(500), 'the view went to the caret');
    ok(painted(s.rows()[498]) && painted(s.rows()[480]), 'and the lines there have their colours at once');
    s.frame();
    eq(s.log.length, 1);
});

group('Page Up and Page Down', function () {
    var s = setup();
    s.ed.setValue(sample(200));
    s.frame();
    s.ta.focus();
    s.caretAt(1, 9);
    var e = s.press('PageDown');
    ok(e.defaultPrevented, 'the browser would jump a whole file');
    eq(s.ed.getCaret(), { line: 15, column: 9 }, 'one screen is 15 lines, less one');
    s.frame();
    ok(s.visible(15));
    eq(s.scroller.scrollTop, 280);
    s.press('PageDown');
    eq(s.ed.getCaret(), { line: 29, column: 9 });
    s.press('PageUp');
    s.press('PageUp');
    eq(s.ed.getCaret(), { line: 1, column: 9 });
    s.press('PageUp');
    eq(s.ed.getCaret(), { line: 1, column: 0 }, 'at the top, Page Up goes to the very start');
    s.frame();
    eq(s.scroller.scrollTop, 0);
    s.caretAt(3, 2);
    s.press('PageDown', { shiftKey: true });
    eq(s.ta.selectionDirection, 'forward');
    ok(s.ta.selectionEnd > s.ta.selectionStart, 'Shift makes a selection');
    eq(s.ed.getCaret(), { line: 17, column: 2 });
    var anchor = s.ta.selectionStart;
    s.press('PageUp', { shiftKey: true });
    s.press('PageUp', { shiftKey: true });
    eq(s.ta.selectionDirection, 'backward');
    eq(s.ta.selectionEnd, anchor, 'the other end of the selection stays');
    s.caretAt(195, 3);
    s.press('PageDown');
    eq(s.ta.selectionStart, s.ta.value.length, 'at the bottom, Page Down goes to the very end');
    e = s.press('PageDown', { altKey: true });
    ok(!e.defaultPrevented);
    eq(s.log, []);
    // read only: the view moves, the selection stays
    s.ed.setReadOnly(true);
    s.scroller.scrollTop = 0;
    s.caretAt(1, 0);
    s.press('PageDown');
    eq(s.scroller.scrollTop, 280);
    eq(s.ed.getCaret(), { line: 1, column: 0 });
});

// ---------------------------------------------------------------- big files
group('6000 lines', function () {
    var s = setup();
    var big = sample(6000);
    var t0 = Date.now();
    s.ed.setValue(big);
    var rounds = s.frame();
    var tLoad = Date.now() - t0;
    eq(s.rows().length, 6000);
    eq(s.nums.childNodes.length, 12, 'line numbers in blocks of 500');
    eq(s.nums.childNodes.map(function (b) { return b.textContent.split('\n').length; }).join(' '),
        '500 500 500 500 500 500 500 500 500 500 500 500');
    eq(s.nums.childNodes[11].textContent.split('\n').pop(), '6000');
    eq(s.nums.childNodes[1].textContent.split('\n')[0], '501');
    var done = s.rows().filter(painted).length;
    ok(done > 14 && done < 200, 'only what is near the screen is coloured: ' + done);
    eq(rounds, 1, 'in one frame');
    ok(!painted(s.rows()[3000]));

    s.scroller.scrollTop = 3000 * 20;
    s.frame();
    ok(painted(s.rows()[3000]) && painted(s.rows()[3010]), 'scrolling colours what comes into view');
    ok(!painted(s.rows()[5000]));

    // count the DOM work of one key press in the middle
    var doc = s.page.doc, made = 0, real = doc.createElement;
    doc.createElement = function (tag) { made++; return real(tag); };
    var firstBlock = s.nums.firstChild, firstText = firstBlock.firstChild;
    s.ta.focus();
    s.caretAt(3005, 6);
    var t1 = Date.now();
    s.ta._type('q');
    s.frame();
    var tKey = Date.now() - t1;
    ok(made < 20, 'one changed line makes ' + made + ' elements');
    made = 0;
    var t2 = Date.now();
    s.ta._type('\n');
    s.frame();
    var tEnter = Date.now() - t2;
    ok(made < 40, 'a new line makes ' + made + ' elements');
    eq(s.rows().length, 6001);
    ok(s.nums.firstChild === firstBlock && firstBlock.firstChild === firstText, 'the first blocks of numbers are not rewritten');
    eq(s.nums.childNodes.length, 13);
    eq(s.nums.lastChild.textContent, '6001', 'the new number opens a block of its own');
    doc.createElement = real;
    eq(s.log.length, 2);
    eq(s.log[1][1], s.ta.value);
    eq(s.rows()[3004].textContent + '\n' + s.rows()[3005].textContent, s.ta.value.split('\n').slice(3004, 3006).join('\n'));
    console.log('     (fake DOM timings: load ' + tLoad + ' ms, key ' + tKey + ' ms, enter ' + tEnter + ' ms)');
    ok(tLoad < 3000 && tKey < 200 && tEnter < 200, 'no long stall');

    // a comment opened at the top: everything below changes state, only the screen is recoloured
    s.scroller.scrollTop = 0;
    s.frame();
    s.caretAt(1, 0);
    made = 0;
    doc.createElement = function (tag) { made++; return real(tag); };
    s.ta._type('/*');
    s.frame();
    doc.createElement = real;
    ok(made < 400, 'made ' + made + ' elements');
    eq(s.rows()[20].firstChild.className, 'sm-ed-comment');
    s.scroller.scrollTop = 5000 * 20;
    s.frame();
    eq(s.rows()[5000].childNodes.length, 1);
    eq(s.rows()[5000].firstChild.className, 'sm-ed-comment', 'lines far away pick the new state up when they are shown');

    // an editor as tall as its text colours it bit by bit, not in one long task
    var tall = setup(null, { size: { w: 600, h: 6000 * 20 + 100 } });
    tall.ed.setValue(big);
    var n = tall.frame();
    ok(n > 5 && n < 30, 'spread over ' + n + ' frames');
    ok(tall.rows().every(painted));
});

group('a parent whose height the browser cannot work out', function () {
    // the usual case: height 100% works, the editor leaves its own height alone
    var fine = setup(null, { noObserver: false });
    fine.page.layout.hostHeight = 400;
    fine.ed.setValue(sample(200));
    fine.frame();
    eq(fine.wrap.style.height, '', 'nothing to repair');
    eq(fine.scroller.clientHeight, 400);
    eq(fine.page.win._observers[0]._seen.length, 1, 'only the scroller is watched');

    // a short text in a parent that does not pass its height on: still nothing to repair
    var s = setup();
    s.page.layout.hostHeight = 400;
    s.page.layout.hostPad = 10;
    s.page.layout.percentWorks = false;
    s.ed.setValue(sample(5));
    s.frame();
    eq(s.wrap.style.height, '');
    ok(s.scroller.clientHeight < 380, 'as tall as its text');

    // the text outgrows the parent: the editor takes the parent's height in pixels
    s.ed.setValue(sample(200));
    eq(s.scroller.clientHeight, 8 + 200 * 20 + 40, 'for a moment as tall as its text');
    s.page.win._resize();          // the browser tells that the scroller grew
    s.frame();
    eq(s.wrap.style.height, '380px', 'the parent is 400 high with 10 of padding above and below');
    eq(s.scroller.clientHeight, 380);
    eq(s.page.win._observers[0]._seen.length, 2, 'and the parent is watched from now on');
    ok(s.page.win._observers[0]._seen[1] === s.page.host);
    s.ed.reveal(150);
    ok(s.visible(150), 'so the end of the code can be reached');
    ok(s.scroller.scrollTop > 0);

    // the parent changes size, the editor follows, both ways
    s.page.layout.hostHeight = 250;
    s.page.win._resize();
    s.frame();
    eq(s.wrap.style.height, '230px');
    s.page.layout.hostHeight = 620;
    s.page.win._resize();
    s.frame();
    eq(s.wrap.style.height, '600px');

    // a parent that is hidden for a while (no height) changes nothing
    s.page.layout.hostHeight = 0;
    s.page.win._resize();
    s.frame();
    eq(s.wrap.style.height, '600px');
    s.page.layout.hostHeight = 620;

    // refresh looks again from scratch
    s.page.layout.percentWorks = true;
    s.ed.refresh();
    eq(s.wrap.style.height, '', 'the pixel height is dropped');
    s.frame();
    eq(s.wrap.style.height, '', 'and not needed any more');
    s.page.layout.percentWorks = false;
    s.ed.refresh();
    s.frame();
    eq(s.wrap.style.height, '600px', 'or taken again');
    s.ed.dispose();
    eq(s.page.win._observers.length, 0);

    // the same without ResizeObserver: the window's resize event does it
    var old = setup(null, { noObserver: true });
    old.page.layout.hostHeight = 300;
    old.page.layout.percentWorks = false;
    old.ed.setValue(sample(100));
    old.frame();
    eq(old.wrap.style.height, '300px', 'setValue with a new number of lines looks at the size by itself');
    old.page.layout.hostHeight = 200;
    old.page.win._resize();
    old.frame();
    eq(old.wrap.style.height, '200px');
});

// ---------------------------------------------------------------- the end
group('dispose', function () {
    var s = setup();
    s.ed.setValue(sample(10));
    s.ed.setMarks([{ line: 2, level: 'error', message: 'e' }]);
    s.ta.focus();
    s.caretAt(1, 0);
    s.ta._type('x');
    eq(s.log.length, 1);
    ok(s.page.win._framesWaiting() > 0);
    eq(s.page.win._observers.length, 1);
    eq(s.page.doc._listening('selectionchange'), 1);
    eq(s.page.win._listening('resize'), 0, 'with a ResizeObserver the window is left alone');
    s.ed.dispose();
    ok(s.wrap.parentNode === null, 'gone from the page');
    eq(s.page.win._framesWaiting(), 0, 'no frame left behind');
    eq(s.page.win._observers.length, 0);
    eq(s.page.doc._listening('selectionchange'), 0, 'nothing left on the document');
    s.ta._type('y');
    s.press('Tab');
    s.press('z', { ctrlKey: true });
    eq(s.log.length, 1, 'no more calls');
    s.ed.dispose();
    s.ed.setValue('zzz');
    s.ed.setMarks([{ line: 1, level: 'error', message: 'e' }]);
    s.ed.setFirstLine(5);
    s.ed.setReadOnly(true);
    s.ed.reveal(3);
    s.ed.focus();
    s.ed.setCaret(1, 1);
    s.ed.refresh();
    eq(s.page.win._framesWaiting(), 0);
    ok(s.page.doc.getElementById('sm-ed-style'), 'the style stays for other editors');
});

group('a browser without frames or ResizeObserver', function () {
    var s = setup(null, { noFrames: true, noObserver: true });
    s.ed.setValue(sample(100));
    ok(!painted(s.rows()[0]));
    s.page.win._timers();
    ok(painted(s.rows()[0]), 'a timer does the work of the frame');
    s.ed.setMarks([{ line: 2, level: 'warning', message: 'w' }]);
    s.ed.refresh();
    s.page.win._timers();
    eq(s.cells().length, 1);

    // without ResizeObserver the window's resize event does the job
    eq(s.page.win._listening('resize'), 1);
    s.scroller.scrollTop = 60 * 20;
    s.scroller.dispatchEvent(fake.makeEvent('scroll', { bubbles: false }));
    s.page.win._timers();
    ok(painted(s.rows()[70]));
    var wide = s.wrap.style.getPropertyValue('--sm-ed-note-max');
    ok(/px$/.test(wide), 'the message boxes got a width: ' + wide);
    eq(wide, (600 - 50 - 28) + 'px');
    s.page.layout.view.w = 300;
    s.page.win._resize();
    s.page.win._timers();
    eq(s.wrap.style.getPropertyValue('--sm-ed-note-max'), (300 - 50 - 28) + 'px', 'a narrower window, narrower boxes');
    s.ed.dispose();
    eq(s.page.win._listening('resize'), 0);
    s.page.win._timers();
});
