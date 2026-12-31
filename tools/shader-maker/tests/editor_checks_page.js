// The checks of tests/editor_page.html: the file itself, then its script run
// against the strict stand-in DOM with every button pressed. Loaded by
// test_editor.js.
'use strict';

const os = require('os');
const child = require('child_process');
const T = require('./test_editor.js');
const ok = T.ok, eq = T.eq, group = T.group, fake = T.fake, SM = T.SM, fs = T.fs, path = T.path;

const PAGE = path.join(__dirname, 'editor_page.html');

// glslangValidator says whether a text is valid GLSL ES 3.00. Without the
// program on this machine the question is skipped, with a line that says so.
function validGlsl(text, what) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-editor-test-'));
    const file = path.join(dir, 'check.frag');
    fs.writeFileSync(file, text + '\n');
    const out = child.spawnSync('glslangValidator', ['-S', 'frag', file], { encoding: 'utf8' });
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
    if (out.error) {
        console.log('     (glslangValidator is not here, ' + what + ' was not checked as GLSL)');
        return;
    }
    eq(out.status, 0, what + ' is valid GLSL ES 3.00: ' + String(out.stdout).slice(0, 400));
}

const html = fs.readFileSync(PAGE, 'utf8');
let sampleMatch = null, sample = '', code = '';

group('the test page: the file', function () {

    // ---- the file itself
    ok(/^<!DOCTYPE html>\n<html lang="en"/.test(html), 'a doctype and a language');
    ok(html.indexOf('<meta charset="utf-8">') > 0);
    var srcs = [];
    html.replace(/<script src="([^"]+)"><\/script>/g, function (m, src) { srcs.push(src); return m; });
    eq(srcs, ['../js/core.js', '../js/editor.js'], 'core.js then editor.js, nothing else');
    srcs.forEach(function (src) { ok(fs.existsSync(path.join(path.dirname(PAGE), src)), src + ' is where the page looks for it'); });
    ok(!/https?:\/\//.test(html), 'no address of another site');
    ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(html), 'no innerHTML, no eval');
    ok(!/[\u2013\u2014]/.test(html), 'no long dashes');
    ok(!/\t/.test(html.replace(/'\\t/g, '')), 'no tab characters in the file');
    ok(!/[ \t]+$/m.test(html), 'no spaces at line ends');
    ok(html.endsWith('</html>\n'), 'ends with one line break');

    sampleMatch = /<script type="text\/plain" id="sample">\n([\s\S]*?)\n<\/script>/.exec(html);
    ok(sampleMatch, 'the sample is in the page');
    sample = sampleMatch[1];
    eq(sample.split('\n').length, 150, 'the sample has 150 lines');
    ok(/^\s*\/\/ ---- /m.test(sample) && /^\s*\/\/ @layer /m.test(sample), 'a marker and a layer line');
    ok(/^\s*const float \w+ = -?\d+\.\d*;\s+\/\/ /m.test(sample), 'knob lines');
    ok(sample.indexOf('Made with the shader maker, format 1') > 0);
    ok(sample.indexOf('</') < 0 && sample.indexOf('<!--') < 0, 'nothing in it can end the script tag');
    validGlsl(sample, 'the sample');

    var scripts = html.match(/<script>\n[\s\S]*?\n<\/script>/g);
    eq(scripts.length, 1, 'one script of its own');
    code = scripts[0].replace(/^<script>\n/, '').replace(/\n<\/script>$/, '');
    new Function(code);       // it parses

    // ---- comments and words meant for people: no semicolon as punctuation
    (function () {
        const strings = [];
        code.replace(/'((?:[^'\\\n]|\\.)*)'/g, function (m, body) { strings.push(body); return m; });
        strings.forEach(function (s) { ok(s.indexOf(';') < 0 || /^\s*(const|float|vec|out|in|uniform|precision|\/\/|\}|\\t|return)/.test(s) || /[;]$/.test(s.trim()) || /;\s+\/\/ /.test(s), 'a string with a semicolon is code: ' + s); });
        const comments = [];
        code.replace(/^\s*\/\/ (.*)$/gm, function (m, body) { comments.push(body); return m; });
        html.replace(/\/\*([\s\S]*?)\*\//g, function (m, body) { comments.push(body); return m; });
        html.replace(/<!--([\s\S]*?)-->/g, function (m, body) { comments.push(body); return m; });
        ok(comments.length > 5);
        comments.forEach(function (c) { ok(c.indexOf(';') < 0, 'a comment with a semicolon: ' + c); });
        const prose = [];
        html.replace(/<(h1|p|title)[^>]*>([^<]+)</g, function (m, tag, body) { prose.push(body); return m; });
        ok(prose.length >= 3);
        prose.forEach(function (c) { ok(c.indexOf(';') < 0, 'a sentence with a semicolon: ' + c); });
    })();
});

group('the test page: every button', function () {
    // ---- run it
    function has(el, cls) { return el.nodeType === 1 && el.className.split(' ').indexOf(cls) >= 0; }
    function find(root, cls) {
        let found = null;
        (function walk(n) {
            if (found) { return; }
            if (has(n, cls)) { found = n; return; }
            n.childNodes.forEach(walk);
        })(root);
        return found;
    }

    const page = fake.makePage({ windowProps: { SM: SM } });
    const doc = page.doc, win = page.win;
    const made = {};
    [['p', 'intro'], ['p', 'missing'], ['div', 'bar'], ['div', 'host'], ['h2', 'log-title'], ['ul', 'log'], ['script', 'sample']]
        .forEach(function (pair) {
            const el = doc.createElement(pair[0]);
            el.id = pair[1];
            (pair[1] === 'host' ? page.host.parentNode : doc.body).appendChild(el);
            made[pair[1]] = el;
        });
    made.sample.textContent = '\n' + sample + '\n';
    doc.documentElement.className = 'page-colours';

    new Function('window', 'document', code)(win, doc);
    win._frame();

    const host = made.host, bar = made.bar, log = made.log;
    const ta = find(host, 'sm-ed-input'), mirror = find(host, 'sm-ed-mirror'), nums = find(host, 'sm-ed-nums');
    ok(ta && mirror, 'the editor is in its box');
    eq(ta.value, sample, 'filled with the sample');
    eq(mirror.childNodes.length, 150);
    eq(nums.textContent.split('\n').length, 150);
    eq(log.childNodes.length, 0, 'filling the editor is not a change by a person');
    ok(made.intro.textContent.length > 40 && made['log-title'].textContent.length > 5, 'the words are on the page');
    ok(log.getAttribute('aria-label'));

    const buttons = bar.childNodes;
    eq(buttons.length, 11);
    buttons.forEach(function (b) {
        eq(b.tagName, 'BUTTON');
        eq(b.getAttribute('type'), 'button');
        ok(b.textContent.length > 3 && b.textContent.indexOf('edpage.') < 0 && b.textContent.indexOf('{') < 0, 'a real label: ' + b.textContent);
    });
    function click(i) { buttons[i].dispatchEvent(fake.makeEvent('click')); win._frame(); }
    function newest() { return log.firstChild.textContent; }
    function cells() {
        const outCells = [];
        (function walk(n) { if (has(n, 'sm-ed-mark')) { outCells.push(n); } n.childNodes.forEach(walk); })(host);
        return outCells;
    }

    // two marks
    click(0);
    eq(cells().length, 2);
    ok(has(cells()[0], 'sm-ed-mark-error') && has(cells()[1], 'sm-ed-mark-warning'));
    ok(has(mirror.childNodes[101], 'sm-ed-line-error') && has(mirror.childNodes[122], 'sm-ed-line-warning'));
    ok(/setMarks with 2 marks/.test(newest()));
    ok(has(log.firstChild, 'from-page'));
    const live = find(host, 'sm-ed-live');
    ok(/^line 102: /.test(live.childNodes[0].textContent) && /^line 123: /.test(live.childNodes[1].textContent));

    // three on one line
    click(1);
    eq(cells().length, 1);
    eq(find(cells()[0], 'sm-ed-note').childNodes.length, 3, 'the three messages share one box');
    ok(has(cells()[0], 'sm-ed-mark-error'));

    // clear
    click(2);
    eq(cells().length, 0);
    eq(live.childNodes.length, 0);

    // read only and back
    click(3);
    eq(ta.readOnly, true);
    ok(/editable/.test(buttons[3].textContent));
    ok(/setReadOnly\(true\)/.test(newest()));
    click(3);
    eq(ta.readOnly, false);
    ok(/read only/.test(buttons[3].textContent));

    // first line 120 and back
    click(4);
    eq(nums.textContent.split('\n')[0], '120');
    eq(nums.textContent.split('\n')[149], '269');
    ok(/first line 1$/.test(buttons[4].textContent));
    click(0);
    ok(/^line 221: /.test(live.childNodes[0].textContent), 'spoken line numbers follow the first line number');
    click(2);
    click(4);
    eq(nums.textContent.split('\n')[0], '1');

    // a person types: one onChange line
    const before = log.childNodes.length;
    ta.focus();
    ta.setSelectionRange(0, 0);
    ta._type('x');
    win._frame();
    eq(log.childNodes.length, before + 1);
    ok(/onChange, the text now has 150 lines and \d+ characters/.test(newest()));
    ok(!has(log.firstChild, 'from-page'));
    ta.dispatchEvent(fake.makeEvent('keydown', { key: 'z', ctrlKey: true }));
    ok(/\. onUndo$/.test(newest()));
    ta.dispatchEvent(fake.makeEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true }));
    ok(/\. onRedo$/.test(newest()));

    // 6000 lines
    let n = log.childNodes.length;
    click(5);
    eq(mirror.childNodes.length, 6000);
    eq(ta.value.split('\n').length, 6000);
    eq(log.childNodes.length, n + 1, 'setValue made no onChange');
    ok(/setValue with 6000 lines/.test(newest()));
    ok(ta.value.split('\n').some(function (l) { return l.length > 400; }), 'a very long line');
    ok(ta.value.split('\n').some(function (l) { return l.charAt(0) === '\t'; }), 'a line with a tab');
    validGlsl(ta.value, 'the 6000 line text');

    // change a number from outside, with the caret somewhere and the view scrolled
    const scroller = find(host, 'sm-ed-scroll');
    ta.setSelectionRange(5000, 5000);
    scroller.scrollTop = 1234;
    win._frame();
    n = log.childNodes.length;
    const old = ta.value;
    click(7);
    ok(ta.value !== old && ta.value.length === old.length + 1, 'the number changed: 0.12 became 0.125');
    ok(ta.value.indexOf('const float size = 0.125;') > 0);
    eq(scroller.scrollTop, 1234, 'the view stayed');
    eq(ta.selectionStart, 5001, 'the caret stayed with its text');
    eq(log.childNodes.length, n + 1);
    ok(/keepScroll/.test(newest()) && /0\.125/.test(newest()));
    click(7);
    ok(ta.value.indexOf('const float size = 0.13;') > 0);

    // back to the sample
    click(6);
    eq(ta.value, sample);
    ok(/setValue with 150 lines/.test(newest()));
    eq(scroller.scrollTop, 0);

    // go to a line
    ta.blur();
    click(8);
    ok(doc.activeElement === ta, 'the code has the focus');
    ok(/reveal\(140\)/.test(newest()));
    const at = ta.value.split('\n').slice(0, 139).join('\n').length + 1;
    eq(ta.selectionStart, at + 8, 'the caret is at the start of the code of line 140');
    ok(scroller.scrollTop > 0, 'and the view went there');

    // the text without a number to change
    ta.setSelectionRange(0, ta.value.length);
    ta._type('void main() {}');
    win._frame();
    click(7);
    ok(/no line with/.test(newest()));

    // colours
    ok(has(doc.documentElement, 'page-colours'));
    click(9);
    ok(!has(doc.documentElement, 'page-colours'));
    ok(/page/.test(buttons[9].textContent));
    click(9);
    ok(has(doc.documentElement, 'page-colours'));

    // empty the list
    ok(log.childNodes.length > 5);
    click(10);
    eq(log.childNodes.length, 0);
    click(2);
    ok(/^1\. /.test(newest()), 'the count starts again');
});

group('the test page: when the scripts did not load', function () {
    // a page where the scripts did not load says so and does nothing else
    (function () {
        const p2 = fake.makePage({ windowProps: { SM: undefined } });
        const missing = p2.doc.createElement('p');
        missing.id = 'missing';
        p2.doc.body.appendChild(missing);
        let wrote = null;
        const loose = new Proxy(missing, {
            set: function (t, k, v) { if (k === 'hidden') { wrote = v; return true; } t[k] = v; return true; }
        });
        const d2 = new Proxy(p2.doc, { get: function (t, k) { return k === 'getElementById' ? function () { return loose; } : t[k]; } });
        new Function('window', 'document', code)(p2.win, d2);
        eq(wrote, false, 'the "did not load" line is shown');
    })();
});
