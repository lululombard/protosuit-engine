// The DOM checks of test_editor.js, first part. Loaded by test_editor.js.
'use strict';

const T = require('./test_editor.js');
const ok = T.ok, eq = T.eq, group = T.group, editor = T.editor, fake = T.fake, SM = T.SM;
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
    ed.onUndo(function () { log.push(['undo']); });
    ed.onRedo(function () { log.push(['redo']); });
    var s = {
        page: page, ed: ed, log: log, ta: ed.textarea, wrap: ed.element,
        scroller: find(page.host, 'sm-ed-scroll'),
        mirror: find(page.host, 'sm-ed-mirror'),
        nums: find(page.host, 'sm-ed-nums'),
        live: find(page.host, 'sm-ed-live'),
        frame: function () { return page.win._frame(); },
        rows: function () { return s.mirror.childNodes; },
        cells: function () { return findAll(page.host, 'sm-ed-mark'); },
        caretAt: function (line, col) {       // 1 based line, as a person counts
            var lines = s.ta.value.split('\n'), pos = 0;
            for (var i = 0; i < line - 1; i++) { pos += lines[i].length + 1; }
            s.ta.setSelectionRange(pos + col, pos + col);
        },
        press: function (name, extra) {
            var e = key(name, extra);
            s.ta.dispatchEvent(e);
            return e;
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

// ---------------------------------------------------------------- structure
group('structure and accessibility', function () {
    var s = setup();
    ok(s.wrap.parentNode === s.page.host && has(s.wrap, 'sm-ed-root'), 'the editor sits in its parent');
    var head = s.page.doc.head;
    eq(head.childNodes.length, 1);
    eq(head.firstChild.id, 'sm-ed-style');
    ok(head.firstChild.textContent.indexOf('.sm-ed-input') > 0, 'the style has rules');
    var other = editor.create(s.page.host, { ariaLabel: 'layer code' });
    eq(head.childNodes.length, 1, 'the style goes in once');
    eq(other.textarea.getAttribute('aria-label'), 'layer code');
    eq(s.ta.getAttribute('aria-label'), 'code');
    eq(s.ta.getAttribute('spellcheck'), 'false');
    eq(s.ta.getAttribute('autocapitalize'), 'off');
    eq(s.ta.getAttribute('autocomplete'), 'off');
    eq(s.ta.getAttribute('wrap'), 'off');
    eq(s.mirror.tagName, 'PRE');
    eq(s.mirror.getAttribute('aria-hidden'), 'true');
    eq(s.live.getAttribute('aria-live'), 'polite');
    var hint = find(s.page.host, 'sm-ed-hint');
    ok(hint.id && s.ta.getAttribute('aria-describedby') === hint.id, 'the keys hint is tied to the textarea');
    ok(other.textarea.getAttribute('aria-describedby') !== hint.id, 'ids differ between editors');
    ok(hint.textContent.indexOf('Escape') > 0);
    var sizer = find(s.page.host, 'sm-ed-sizer');
    ok(has(sizer.childNodes[0], 'sm-ed-body') && has(sizer.childNodes[1], 'sm-ed-gutter'), 'gutter after the body in the page');
    var bodyKids = find(s.page.host, 'sm-ed-body').childNodes;
    ok(bodyKids[0] === s.mirror && bodyKids[1] === s.ta, 'textarea over the mirror');
    eq(s.rows().length, 1, 'an empty editor has one line');
    eq(s.nums.textContent, '1');
    eq(s.ed.getValue(), '');
    // every class the editor uses carries its prefix, in the page and in the style
    var all = setup({ readOnly: true });
    all.ed.setValue(sample(30) + '\n#define A 1 /* x */\n    // @layer code\nuniform float iTime;');
    all.ed.setMarks([{ line: 2, level: 'error', message: 'e' }, { line: 2, level: 'info', message: 'i' },
        { line: 5, level: 'warning', message: 'w' }]);
    all.ta.focus();
    all.caretAt(5, 0);
    all.frame();
    var names = {};
    (function walk(n) {
        if (n.nodeType === 1) { n.className.split(/\s+/).filter(Boolean).forEach(function (c) { names[c] = true; }); }
        n.childNodes.forEach(walk);
    })(all.page.host);
    ok(Object.keys(names).length > 20, 'classes found: ' + Object.keys(names).length);
    Object.keys(names).forEach(function (c) { ok(c.indexOf('sm-ed-') === 0, 'class ' + c); });
    var ruleClasses = head.firstChild.textContent.match(/\.[A-Za-z_][\w-]*/g).filter(function (c) { return !/^\.\d/.test(c); });
    ruleClasses.forEach(function (c) { ok(c.indexOf('.sm-ed-') === 0, 'style class ' + c); });
    // the info level is the look a mark has by default, read only is a hook for the page
    var plain = ['sm-ed-readonly', 'sm-ed-mark-info', 'sm-ed-note-info'];
    Object.keys(names).forEach(function (c) {
        ok(plain.indexOf(c) >= 0 || ruleClasses.indexOf('.' + c) >= 0, 'the style knows ' + c);
    });

    var made = setup({ readOnly: true, firstLine: 40, value: 'a\nb' });
    eq(made.ta.readOnly, true);
    ok(has(made.wrap, 'sm-ed-readonly'));
    eq(made.nums.textContent, '40\n41');
    eq(made.ed.getValue(), 'a\nb');
    eq(made.log, []);
});

// ---------------------------------------------------------------- text in and out
group('setValue and getValue', function () {
    var s = setup(), text = sample(30);
    s.ed.setValue(text);
    eq(s.log, [], 'setValue tells nobody');
    ok(s.ed.getValue() === text);
    eq(s.ta.value, text);
    eq(s.rows().length, 30);
    eq(s.rows().map(function (r) { return r.textContent; }).join('\n'), text, 'the mirror holds the same text');
    eq(s.nums.textContent, Array.from({ length: 30 }, function (_, i) { return i + 1; }).join('\n'));
    eq([s.ta.selectionStart, s.ta.selectionEnd], [0, 0], 'a new text starts with the caret at the top');
    ok(painted(s.rows()[1]), 'a short text is coloured at once');
    var long = setup();
    long.ed.setValue(sample(100));
    ok(!painted(long.rows()[1]), 'a long one waits for the frame');
    long.frame();
    ok(painted(long.rows()[1]) && painted(long.rows()[50]), 'then the colours come');
    ok(!painted(long.rows()[99]), 'but not for lines far from the screen');
    s.frame();
    ok(has(s.rows()[0], 'sm-ed-line-marker'), 'a marker line gets its band');
    ok(!has(s.rows()[1], 'sm-ed-line-marker'));
    eq(s.rows()[0].firstChild.nodeType, 3, 'leading spaces are plain text');
    eq(s.rows()[0].childNodes[1].className, 'sm-ed-marker');
    eq(s.rows().map(function (r) { return r.textContent; }).join('\n'), text, 'still the same text after colouring');

    s.ed.setValue(text + '\n');
    eq(s.rows().length, 31, 'a trailing newline gives one more line in the mirror');
    eq(s.rows()[30].textContent, '');
    eq(s.nums.textContent.split('\n').length, 31);
    s.ed.setValue('');
    eq(s.rows().length, 1);
    s.ed.setValue(null);
    eq(s.ed.getValue(), '');
    s.ed.setValue(42);
    eq(s.ed.getValue(), '42');
    eq(s.log, []);

    var nasty = '<img src=x onerror=alert(1)> /* <b> */ "x" & y';
    s.ed.setValue(nasty);
    s.frame();
    eq(s.rows()[0].textContent, nasty, 'markup in the text stays text');
    ok(s.rows()[0].childNodes.every(function (c) { return c.nodeType === 3 || c.tagName === 'SPAN'; }));
});

group('line endings', function () {
    var s = setup();
    var win = 'float a;\r\nfloat b;\r\n';
    s.ed.setValue(win);
    eq(s.ta.value, 'float a;\nfloat b;\n');
    ok(s.ed.getValue() === win, 'untouched, the very same string comes back');
    s.ta.setSelectionRange(0, 0);
    s.ta._type('x');
    eq(s.log, [['change', 'xfloat a;\r\nfloat b;\r\n']], 'a Windows file keeps its line ends');
    eq(s.ed.getValue(), 'xfloat a;\r\nfloat b;\r\n');
    s.log.length = 0;
    s.ed.setValue('a\r\nb\nc');
    eq(s.ed.getValue(), 'a\r\nb\nc');
    s.ta.setSelectionRange(0, 0);
    s.ta._type('x');
    eq(s.log, [['change', 'xa\nb\nc']], 'mixed line ends become \\n once the text is edited');
});

// ---------------------------------------------------------------- typing
group('typing', function () {
    var s = setup();
    s.ed.setValue(sample(30));
    s.frame();
    s.ta.focus();
    s.caretAt(2, 4);
    var rowBefore = s.rows()[1];
    s.ta._type('x');
    eq(s.log.length, 1);
    eq(s.log[0][0], 'change');
    eq(s.log[0][1], s.ta.value);
    eq(s.rows()[1].textContent, '    xfloat v2 = 2.0 * iTime;');
    ok(s.rows()[1] === rowBefore, 'the line element is kept');
    ok(painted(s.rows()[1]), 'a changed line is coloured at once');
    eq(s.rows().length, 30);
    s.ta._type('\n');
    eq(s.rows().length, 31);
    eq(s.rows()[1].textContent, '    x');
    eq(s.rows()[2].textContent, 'float v2 = 2.0 * iTime;');
    eq(s.nums.textContent.split('\n').length, 31);
    eq(s.log.length, 2);
    s.ta._backspace();
    eq(s.rows().length, 30);
    eq(s.log.length, 3);
    eq(s.ed.getValue(), s.ta.value);
    s.frame();
    eq(s.rows().map(function (r) { return r.textContent; }).join('\n'), s.ta.value);

    // a paste of many lines
    s.caretAt(5, 0);
    s.ta._type(sample(200) + '\n');
    eq(s.rows().length, 230);
    s.frame();
    eq(s.rows().map(function (r) { return r.textContent; }).join('\n'), s.ta.value);
    eq(s.nums.textContent.split('\n').length, 230);
    // select all and type over it
    s.ta.setSelectionRange(0, s.ta.value.length);
    s.ta._type('z');
    eq(s.rows().length, 1);
    eq(s.rows()[0].textContent, 'z');
    eq(s.nums.textContent, '1');
});

group('a comment that opens or closes recolours what follows', function () {
    var s = setup();
    s.ed.setValue('float a;\nfloat b;\nfloat c;');
    s.frame();
    eq(s.rows()[2].firstChild.className, 'sm-ed-type');
    s.ta.focus();
    s.caretAt(1, 0);
    s.ta._type('/*');
    s.frame();
    eq(s.rows()[1].childNodes.length, 1);
    eq(s.rows()[1].firstChild.className, 'sm-ed-comment');
    eq(s.rows()[2].firstChild.className, 'sm-ed-comment');
    s.caretAt(2, 7);
    s.ta._type('*/');
    s.frame();
    eq(s.rows()[1].firstChild.textContent, 'float b*/');
    eq(s.rows()[2].firstChild.className, 'sm-ed-type', 'the line after the close is code again');
    s.ta.setSelectionRange(0, 2);
    s.ta._type('');
    s.frame();
    eq(s.rows()[0].firstChild.className, 'sm-ed-type');
    eq(s.rows()[1].firstChild.className, 'sm-ed-type');
});

// ---------------------------------------------------------------- keys
group('keys', function () {
    var s = setup();
    s.ed.setValue('void main() {\n    float a;\n}');
    s.ta.focus();
    s.caretAt(2, 4);
    var e = s.press('Tab');
    ok(e.defaultPrevented, 'Tab stays in the editor');
    eq(s.ta.value, 'void main() {\n        float a;\n}');
    eq(s.ed.getCaret(), { line: 2, column: 8 });
    eq(s.log.length, 1, 'a key edit counts as an edit by the person');
    e = s.press('Tab', { shiftKey: true });
    ok(e.defaultPrevented);
    eq(s.ta.value, 'void main() {\n    float a;\n}');
    eq(s.ed.getCaret(), { line: 2, column: 4 });
    eq(s.log.length, 2);

    s.caretAt(1, 13);
    e = s.press('Enter');
    ok(e.defaultPrevented);
    eq(s.ta.value, 'void main() {\n    \n    float a;\n}');
    eq(s.ed.getCaret(), { line: 2, column: 4 });
    eq(s.rows().length, 4);

    s.caretAt(3, 6);
    e = s.press('/', { ctrlKey: true });
    ok(e.defaultPrevented);
    eq(s.ta.value, 'void main() {\n    \n    // float a;\n}');
    eq(s.ed.getCaret(), { line: 3, column: 9 });
    e = s.press('/', { metaKey: true });
    eq(s.ta.value, 'void main() {\n    \n    float a;\n}');
    // a keyboard where "/" needs Shift: the key that stands for it (code 191) works too
    e = s.press('\u00e9', { ctrlKey: true, keyCode: 191, code: 'Slash' });
    ok(e.defaultPrevented);
    eq(s.ta.value, 'void main() {\n    \n    // float a;\n}');
    e = s.press(':', { ctrlKey: true, keyCode: 191, code: 'Period' });
    eq(s.ta.value, 'void main() {\n    \n    float a;\n}');
    e = s.press('?', { ctrlKey: true, shiftKey: true, keyCode: 191, code: 'Slash' });
    ok(!e.defaultPrevented, 'with Shift it is another shortcut, left to the page');
    e = s.press('-', { ctrlKey: true, keyCode: 189, code: 'Slash' });
    ok(!e.defaultPrevented, 'the zoom keys are left alone');
    e = s.press('/', { ctrlKey: true, altKey: true, keyCode: 191 });
    ok(!e.defaultPrevented, 'not with Alt');
    e = s.press('/');
    ok(!e.defaultPrevented, 'a plain slash is typed');
    eq(s.ta.value, 'void main() {\n    \n    float a;\n}');

    // several lines selected
    s.ta.setSelectionRange(0, s.ta.value.length);
    s.press('Tab');
    eq(s.ta.value, '    void main() {\n        \n        float a;\n    }', 'a line of spaces moves with the rest');
    eq([s.ta.selectionStart, s.ta.selectionEnd], [0, s.ta.value.length]);
    s.press('Tab', { shiftKey: true });
    eq(s.ta.value, 'void main() {\n    \n    float a;\n}');

    // Escape lets the next Tab go
    var n = s.log.length, before = s.ta.value;
    s.press('Escape');
    e = s.press('Tab');
    ok(!e.defaultPrevented, 'after Escape, Tab leaves the editor');
    eq(s.ta.value, before);
    e = s.press('Tab');
    ok(e.defaultPrevented, 'only once');
    s.press('Tab', { shiftKey: true });
    s.press('Escape');
    s.press('Shift');
    e = s.press('Tab', { shiftKey: true });
    ok(!e.defaultPrevented, 'the Shift key in between does not cancel it');
    s.press('Escape');
    s.press('a');
    e = s.press('Tab');
    ok(e.defaultPrevented, 'any other key does');
    s.press('Tab', { shiftKey: true });
    eq(s.ta.value, before);

    // an input method is busy: hands off
    e = s.press('Enter', { isComposing: true });
    ok(!e.defaultPrevented);
    e = s.press('Process', { keyCode: 229 });
    ok(!e.defaultPrevented);
    e = s.press('Tab', { altKey: true });
    ok(!e.defaultPrevented);
    eq(s.ta.value, before);
    ok(n <= s.log.length);
});

group('undo and redo go to the page', function () {
    var s = setup();
    s.ed.setValue('abc');
    s.ta.focus();
    var e = s.press('z', { ctrlKey: true });
    ok(e.defaultPrevented && e._stopped, 'the textarea never undoes by itself');
    e = s.press('z', { metaKey: true });
    ok(e.defaultPrevented);
    e = s.press('Z', { ctrlKey: true, shiftKey: true });
    ok(e.defaultPrevented && e._stopped);
    e = s.press('z', { metaKey: true, shiftKey: true });
    e = s.press('y', { ctrlKey: true });
    ok(e.defaultPrevented);
    e = s.press('\u044f', { ctrlKey: true, code: 'KeyZ' });
    ok(e.defaultPrevented, 'a keyboard without Latin letters');
    eq(s.log, [['undo'], ['undo'], ['redo'], ['redo'], ['redo'], ['undo']]);
    s.log.length = 0;
    e = s.press('z', { ctrlKey: true, altKey: true });
    ok(!e.defaultPrevented, 'AltGr combinations are left alone');
    e = s.press('z');
    ok(!e.defaultPrevented);
    e = s.press('c', { ctrlKey: true });
    ok(!e.defaultPrevented);
    e = s.press('y', { metaKey: true });
    ok(!e.defaultPrevented, 'cmd Y belongs to the browser');
    e = s.press('Y', { ctrlKey: true, shiftKey: true });
    ok(!e.defaultPrevented);
    eq(s.log, []);
    var b = fake.makeEvent('beforeinput', { inputType: 'historyUndo' });
    s.ta.dispatchEvent(b);
    ok(b.defaultPrevented);
    b = fake.makeEvent('beforeinput', { inputType: 'historyRedo' });
    s.ta.dispatchEvent(b);
    b = fake.makeEvent('beforeinput', { inputType: 'insertText' });
    s.ta.dispatchEvent(b);
    ok(!b.defaultPrevented);
    eq(s.log, [['undo'], ['redo']]);
    eq(s.ta.value, 'abc');
    // read only: the page still owns undo
    s.ed.setReadOnly(true);
    s.log.length = 0;
    e = s.press('z', { ctrlKey: true });
    ok(e.defaultPrevented);
    eq(s.log, [['undo']]);
    // a function handed to onChange can be taken away again
    var hits = 0, stop = s.ed.onUndo(function () { hits++; });
    s.press('z', { ctrlKey: true });
    stop();
    s.press('z', { ctrlKey: true });
    eq(hits, 1);
});

group('read only', function () {
    var s = setup();
    s.ed.setValue('    a;\n    b;');
    s.ed.setReadOnly(true);
    ok(s.ta.readOnly && has(s.wrap, 'sm-ed-readonly'));
    s.ta.focus();
    s.caretAt(1, 4);
    var e = s.press('Tab');
    ok(!e.defaultPrevented, 'Tab moves on');
    e = s.press('Enter');
    ok(!e.defaultPrevented);
    e = s.press('/', { ctrlKey: true });
    ok(!e.defaultPrevented);
    eq(s.ta.value, '    a;\n    b;');
    eq(s.log, []);
    s.ed.setValue('    c;');
    eq(s.ed.getValue(), '    c;', 'the page can still set the text');
    s.ed.setReadOnly(false);
    ok(!s.ta.readOnly && !has(s.wrap, 'sm-ed-readonly'));
    e = s.press('Tab');
    ok(e.defaultPrevented);
});

group('input methods', function () {
    var s = setup();
    s.ed.setValue('ab');
    s.ta.focus();
    s.ta.setSelectionRange(2, 2);
    s.ta.dispatchEvent(fake.makeEvent('compositionstart'));
    s.ta._type('k', { isComposing: true });
    s.ta._type('a', { isComposing: true });
    eq(s.log, [], 'nothing is told while the letters are being made');
    eq(s.rows()[0].textContent, 'abka', 'but the mirror follows');
    s.ta.dispatchEvent(fake.makeEvent('compositionend'));
    s.page.win._timers();
    eq(s.log, [['change', 'abka']]);
    s.page.win._timers();
    eq(s.log.length, 1);
});

// ---------------------------------------------------------------- setValue with keepScroll
group('keepScroll', function () {
    var s = setup(), lines = sample(100).split('\n');
    lines[29] = '    float wide = ' + new Array(40).join('1.0 + ') + '1.0;';
    s.ed.setValue(lines.join('\n'));
    s.frame();
    s.ta.focus();
    s.caretAt(50, 7);
    s.scroller.scrollTop = 800;
    s.scroller.scrollLeft = 16;
    s.frame();
    eq(s.ed.getCaret(), { line: 50, column: 7 });

    // the same text: nothing moves, with or without keepScroll
    s.ta.setSelectionRange(s.ta.selectionStart, s.ta.selectionStart + 5, 'backward');
    var sel = [s.ta.selectionStart, s.ta.selectionEnd, s.ta.selectionDirection];
    s.ed.setValue(lines.join('\n'));
    eq([s.ta.selectionStart, s.ta.selectionEnd, s.ta.selectionDirection], sel);
    eq(s.scroller.scrollTop, 800);
    s.caretAt(50, 7);

    // a number changes on another line, as a slider would do it
    var next = lines.slice();
    next[9] = '    float v10 = 123456.789 * iTime;';
    s.ed.setValue(next.join('\n'), { keepScroll: true });
    eq(s.ed.getCaret(), { line: 50, column: 7 }, 'same line and column');
    eq([s.ta.selectionStart, s.ta.selectionEnd][0], s.ta.selectionEnd, 'still a caret');
    eq(s.scroller.scrollTop, 800);
    eq(s.scroller.scrollLeft, 16);
    eq(s.log, []);
    eq(s.rows()[9].textContent, next[9]);
    ok(painted(s.rows()[9]), 'the changed line is coloured at once, no flash of plain text');

    // lines put in above: the caret stays on its line of code
    var more = next.slice(0, 4).concat(['    // new', '    // lines'], next.slice(4));
    s.ed.setValue(more.join('\n'), { keepScroll: true });
    eq(s.ed.getCaret(), { line: 52, column: 7 });
    eq(s.scroller.scrollTop, 800, 'the view itself does not move');

    // lines put in below: nothing to do
    var below = more.slice(0, 80).concat(['    // tail'], more.slice(80));
    s.ed.setValue(below.join('\n'), { keepScroll: true });
    eq(s.ed.getCaret(), { line: 52, column: 7 });

    // the caret's own line gets shorter: the column is clamped
    var shorter = below.slice();
    shorter[51] = '  x';
    s.ed.setValue(shorter.join('\n'), { keepScroll: true });
    eq(s.ed.getCaret(), { line: 52, column: 3 });

    // a selection keeps both ends
    s.ta.setSelectionRange(s.ta.value.indexOf('v20 '), s.ta.value.indexOf('v23 '), 'backward');
    var from = s.ed.getCaret();
    var again = shorter.slice();
    again[2] = '    float v3 = 0.5;';
    s.ed.setValue(again.join('\n'), { keepScroll: true });
    eq(s.ta.value.slice(s.ta.selectionStart, s.ta.selectionStart + 4), 'v20 ');
    eq(s.ta.value.slice(s.ta.selectionEnd, s.ta.selectionEnd + 4), 'v23 ');
    eq(s.ta.selectionDirection, 'backward');
    eq(s.ed.getCaret(), from);

    // the text gets much shorter: the nearest place that still exists
    s.caretAt(90, 5);
    s.ed.setValue('one\ntwo', { keepScroll: true });
    eq(s.ed.getCaret(), { line: 2, column: 3 });
    eq(s.scroller.scrollTop, 0, 'the browser clamps the view');

    // without keepScroll: top left, caret at the start
    s.ed.setValue(lines.join('\n'));
    s.scroller.scrollTop = 500;
    s.caretAt(40, 2);
    s.ed.setValue(next.join('\n'));
    eq(s.ed.getCaret(), { line: 1, column: 0 });
    eq(s.scroller.scrollTop, 0);
    eq(s.log, []);
});

