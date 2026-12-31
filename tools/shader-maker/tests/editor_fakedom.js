// A small strict stand-in for the browser, enough to run the editor's DOM code
// in Node (used by test_editor.js). Reading or writing a property it does not know throws, so a typo in
// a DOM name shows up as a failed test. Every name in here is a real DOM name
// (checked by hand against the DOM standard), except those that start with _.
'use strict';

function strict(obj, label) {
    return new Proxy(obj, {
        get: function (t, k, r) {
            if (typeof k === 'symbol' || k in t) { return Reflect.get(t, k, r); }
            if (k === 'then' || k === 'toJSON' || k === 'inspect') { return undefined; }
            throw new Error('fake DOM: read of unknown property ' + label + '.' + String(k));
        },
        set: function (t, k, v, r) {
            if (typeof k === 'symbol' || k in t) { return Reflect.set(t, k, v, r); }
            throw new Error('fake DOM: write of unknown property ' + label + '.' + String(k));
        }
    });
}

function makeEvent(type, props) {
    var e = {
        type: type, target: null, bubbles: true, defaultPrevented: false, _stopped: false,
        key: '', code: '', keyCode: 0, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
        isComposing: false, inputType: '',
        preventDefault: function () { this.defaultPrevented = true; },
        stopPropagation: function () { this._stopped = true; }
    };
    Object.keys(props || {}).forEach(function (k) {
        if (!(k in e)) { throw new Error('makeEvent: unknown field ' + k); }
        e[k] = props[k];
    });
    return strict(e, 'event');
}

function Node(doc, nodeType) {
    this.ownerDocument = doc;
    this.nodeType = nodeType;
    this.parentNode = null;
    this.childNodes = [];
    this._listeners = {};
}
Object.defineProperties(Node.prototype, {
    firstChild: { get: function () { return this.childNodes[0] || null; } },
    lastChild: { get: function () { return this.childNodes[this.childNodes.length - 1] || null; } },
    nextSibling: {
        get: function () {
            if (!this.parentNode) { return null; }
            var list = this.parentNode.childNodes;
            return list[list.indexOf(this._self) + 1] || null;
        }
    },
    textContent: {
        get: function () {
            if (this.nodeType === 3) { return this.nodeValue; }
            return this.childNodes.map(function (c) { return c.textContent; }).join('');
        },
        set: function (v) {
            if (this.nodeType === 3) { this.nodeValue = String(v); return; }
            while (this.childNodes.length) { this.removeChild(this.childNodes[0]); }
            v = v === null || v === undefined ? '' : String(v);
            if (v !== '') { this.appendChild(this.ownerDocument.createTextNode(v)); }
        }
    }
});
Node.prototype.appendChild = function (node) { return this.insertBefore(node, null); };
Node.prototype.insertBefore = function (node, ref) {
    if (arguments.length < 2 || ref === undefined) { throw new Error('insertBefore needs its second argument'); }
    var self = this._self;
    if (node.nodeType === 11) {
        node.childNodes.slice().forEach(function (k) { self.insertBefore(k, ref); });
        return node;
    }
    if (node.parentNode) { node.parentNode.removeChild(node); }
    if (ref === null) {
        this.childNodes.push(node);
    } else {
        var i = this.childNodes.indexOf(ref);
        if (i < 0) { throw new Error('insertBefore: the reference node is not a child'); }
        this.childNodes.splice(i, 0, node);
    }
    node.parentNode = self;
    return node;
};
Node.prototype.removeChild = function (node) {
    var i = this.childNodes.indexOf(node);
    if (i < 0) { throw new Error('removeChild: not a child'); }
    this.childNodes.splice(i, 1);
    node.parentNode = null;
    return node;
};
Node.prototype.addEventListener = function (name, fn, opts) {
    if (typeof fn !== 'function') { throw new Error('addEventListener needs a function'); }
    (this._listeners[name] = this._listeners[name] || []).push(fn);
};
Node.prototype.removeEventListener = function (name, fn, opts) {
    var list = this._listeners[name] || [], i = list.indexOf(fn);
    if (i >= 0) { list.splice(i, 1); }
};
Node.prototype.dispatchEvent = function (e) {
    if (!e.target) { e.target = this._self; }
    (this._listeners[e.type] || []).slice().forEach(function (fn) { fn(e); });
    if (e.bubbles && !e._stopped && this.parentNode) { this.parentNode.dispatchEvent(e); }
    return !e.defaultPrevented;
};

function Style() { this.top = ''; this.height = ''; this._props = {}; }
Style.prototype.setProperty = function (k, v) { this._props[k] = String(v); };
Style.prototype.getPropertyValue = function (k) { return this._props[k] || ''; };

function ClassList(el) { this._el = el; }
ClassList.prototype._list = function () { return this._el.className.split(/\s+/).filter(Boolean); };
ClassList.prototype.contains = function (c) { return this._list().indexOf(c) >= 0; };
ClassList.prototype.add = function (c) { if (!this.contains(c)) { this._el.className = this._list().concat([c]).join(' '); } };
ClassList.prototype.remove = function (c) { this._el.className = this._list().filter(function (x) { return x !== c; }).join(' '); };

function Element(doc, tag) {
    Node.call(this, doc, 1);
    this.tagName = tag.toUpperCase();
    this.className = '';
    this.id = '';
    this._attrs = {};
    this.style = strict(new Style(), 'style');
    this.classList = new ClassList(this);
    this._scrollTop = 0;
    this._scrollLeft = 0;
}
Element.prototype = Object.create(Node.prototype);
Element.prototype.setAttribute = function (k, v) { this._attrs[k] = String(v); };
Element.prototype.getAttribute = function (k) { return k in this._attrs ? this._attrs[k] : null; };
Element.prototype.getBoundingClientRect = function () { return this.ownerDocument._layout.rect(this._self); };
Element.prototype.focus = function (opts) {
    var doc = this.ownerDocument;
    if (doc.activeElement === this._self) { return; }
    var old = doc.activeElement;
    doc.activeElement = this._self;
    if (old && old.dispatchEvent) { old.dispatchEvent(makeEvent('blur', { bubbles: false })); }
    this.dispatchEvent(makeEvent('focus', { bubbles: false }));
};
Element.prototype.blur = function () {
    var doc = this.ownerDocument;
    if (doc.activeElement !== this._self) { return; }
    doc.activeElement = doc.body;
    this.dispatchEvent(makeEvent('blur', { bubbles: false }));
};
['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth', 'clientLeft', 'clientTop'].forEach(function (name) {
    Object.defineProperty(Element.prototype, name, {
        get: function () { return this.ownerDocument._layout.metric(this._self, name); }
    });
});
['scrollTop', 'scrollLeft'].forEach(function (name) {
    Object.defineProperty(Element.prototype, name, {
        get: function () { return this['_' + name]; },
        set: function (v) {
            v = Number(v);
            if (v !== v) { throw new Error(name + ' set to NaN'); }
            var max = this.ownerDocument._layout.maxScroll(this._self, name);
            var next = Math.max(0, Math.min(max, v));
            if (next !== this['_' + name]) {
                this['_' + name] = next;
                this.ownerDocument._scrolled.add(this._self);
            }
        }
    });
});

function TextArea(doc) {
    Element.call(this, doc, 'textarea');
    this._value = '';
    this._selStart = 0;
    this._selEnd = 0;
    this._selDir = 'none';
    this.readOnly = false;
}
TextArea.prototype = Object.create(Element.prototype);
Object.defineProperties(TextArea.prototype, {
    value: {
        get: function () { return this._value; },
        set: function (v) {
            v = String(v).replace(/\r\n?/g, '\n');
            if (v !== this._value) {
                this._value = v;
                this._selStart = this._selEnd = v.length;      // the standard moves the caret to the end
                this._selDir = 'none';
            }
        }
    },
    selectionStart: { get: function () { return this._selStart; } },
    selectionEnd: { get: function () { return this._selEnd; } },
    selectionDirection: { get: function () { return this._selDir; } }
});
TextArea.prototype.setSelectionRange = function (a, b, dir) {
    if (typeof a !== 'number' || typeof b !== 'number' || a !== a || b !== b) {
        throw new Error('setSelectionRange needs two numbers, got ' + a + ', ' + b);
    }
    if (dir !== undefined && dir !== 'forward' && dir !== 'backward' && dir !== 'none') {
        throw new Error('setSelectionRange: bad direction ' + dir);
    }
    var n = this._value.length;
    b = Math.max(0, Math.min(n, b));
    a = Math.max(0, Math.min(b, a));
    this._selStart = a;
    this._selEnd = b;
    this._selDir = dir || 'none';
};
TextArea.prototype.setRangeText = function (text, start, end, mode) {
    if (arguments.length !== 4) { throw new Error('this test wants setRangeText with 4 arguments'); }
    if (['select', 'start', 'end', 'preserve'].indexOf(mode) < 0) { throw new Error('setRangeText: bad mode ' + mode); }
    if (start > end) { throw new Error('setRangeText: IndexSizeError'); }
    var n = this._value.length;
    start = Math.min(start, n);
    end = Math.min(end, n);
    text = String(text).replace(/\r\n?/g, '\n');
    var a = this._selStart, b = this._selEnd, delta = text.length - (end - start);
    this._value = this._value.slice(0, start) + text + this._value.slice(end);
    if (mode === 'preserve') {
        if (a > end) { a += delta; } else if (a > start) { a = start; }
        if (b > end) { b += delta; } else if (b > start) { b = start + text.length; }
    } else if (mode === 'select') { a = start; b = start + text.length; }
    else if (mode === 'start') { a = b = start; }
    else { a = b = start + text.length; }
    this._selStart = a;
    this._selEnd = b;
};
// what a person does: type or paste over the selection. Fires the input event.
TextArea.prototype._type = function (text, extra) {
    if (this.readOnly) { return; }
    var a = this._selStart, b = this._selEnd;
    this._value = this._value.slice(0, a) + text + this._value.slice(b);
    this._selStart = this._selEnd = a + text.length;
    this._selDir = 'none';
    this.dispatchEvent(makeEvent('input', extra));
};
TextArea.prototype._backspace = function () {
    if (this.readOnly) { return; }
    var a = this._selStart, b = this._selEnd;
    if (a === b) { if (a === 0) { return; } a--; }
    this._value = this._value.slice(0, a) + this._value.slice(b);
    this._selStart = this._selEnd = a;
    this.dispatchEvent(makeEvent('input'));
};

function Range(doc) { this._doc = doc; this._start = null; this._end = null; }
Range.prototype.setStart = function (node, offset) { this._start = { node: node, offset: offset }; };
Range.prototype.setEnd = function (node, offset) { this._end = { node: node, offset: offset }; };
Range.prototype.getBoundingClientRect = function () { return this._doc._layout.rangeRect(this._start, this._end); };

function makeDocument() {
    var doc = {
        nodeType: 9, activeElement: null, defaultView: null, documentElement: null, head: null, body: null,
        _layout: null, _scrolled: new Set(), _listeners: {}
    };
    doc.addEventListener = Node.prototype.addEventListener;
    doc.removeEventListener = Node.prototype.removeEventListener;
    doc.dispatchEvent = function (e) {
        (doc._listeners[e.type] || []).slice().forEach(function (fn) { fn(e); });
        return !e.defaultPrevented;
    };
    doc._listening = function (name) { return (doc._listeners[name] || []).length; };
    var proxy = null;
    function wrap(raw, label) {
        var p = strict(raw, label);
        raw._self = p;
        return p;
    }
    doc.createElement = function (tag) {
        if (typeof tag !== 'string') { throw new Error('createElement needs a tag name'); }
        return wrap(tag === 'textarea' ? new TextArea(proxy) : new Element(proxy, tag), '<' + tag + '>');
    };
    doc.createTextNode = function (text) {
        var raw = new Node(proxy, 3);
        raw.nodeValue = String(text);
        return wrap(raw, '#text');
    };
    doc.createDocumentFragment = function () { return wrap(new Node(proxy, 11), '#fragment'); };
    doc.createRange = function () { return strict(new Range(proxy), 'range'); };
    doc.getElementById = function (id) {
        var found = null;
        (function walk(node) {
            if (found) { return; }
            if (node.nodeType === 1 && node.id === id) { found = node; return; }
            node.childNodes.forEach(walk);
        })(doc.documentElement);
        return found;
    };
    proxy = strict(doc, 'document');
    doc.documentElement = proxy.createElement('html');
    doc.head = proxy.createElement('head');
    doc.body = proxy.createElement('body');
    doc.documentElement.appendChild(doc.head);
    doc.documentElement.appendChild(doc.body);
    doc.activeElement = doc.body;
    return proxy;
}

// The window, with a hand cranked clock: frames and timers run when the test says so.
function makeWindow(doc, options) {
    options = options || {};
    var frames = [], timers = [], nextId = 1;
    var win = {
        // feature tests read these, an old browser has them undefined
        requestAnimationFrame: undefined, cancelAnimationFrame: undefined, ResizeObserver: undefined,
        _observers: [],
        _styleReads: 0,
        getComputedStyle: function (el) {
            win._styleReads++;
            return strict(doc._layout.style(el), 'computedStyle');
        },
        setTimeout: function (fn, ms) { timers.push({ id: nextId, fn: fn }); return nextId++; },
        clearTimeout: function (id) { timers = timers.filter(function (t) { return t.id !== id; }); },
        _listeners: {},
        addEventListener: Node.prototype.addEventListener,
        removeEventListener: Node.prototype.removeEventListener,
        dispatchEvent: function (e) {
            (win._listeners[e.type] || []).slice().forEach(function (fn) { fn(e); });
            return !e.defaultPrevented;
        },
        _listening: function (name) { return (win._listeners[name] || []).length; },
        // run what is due: scroll events first, like a browser, then the frame callbacks
        _frame: function () {
            var rounds = 0;
            do {
                var moved = Array.from(doc._scrolled);
                doc._scrolled.clear();
                moved.forEach(function (el) { el.dispatchEvent(makeEvent('scroll', { bubbles: false })); });
                var due = frames;
                frames = [];
                due.forEach(function (f) { f.fn(0); });
                if (++rounds > 50) { throw new Error('frames never settle'); }
            } while (frames.length || doc._scrolled.size);
            return rounds;
        },
        _framesWaiting: function () { return frames.length; },
        // one frame only: the scroll events that are due, then the callbacks
        _frameOnce: function () {
            var moved = Array.from(doc._scrolled);
            doc._scrolled.clear();
            moved.forEach(function (el) { el.dispatchEvent(makeEvent('scroll', { bubbles: false })); });
            var due = frames;
            frames = [];
            due.forEach(function (f) { f.fn(0); });
        },
        _timers: function () {
            var due = timers;
            timers = [];
            due.forEach(function (t) { t.fn(); });
        },
        _resize: function () {
            win._observers.forEach(function (o) { o._fn([], o); });
            win.dispatchEvent(makeEvent('resize', { bubbles: false }));
        }
    };
    if (!options.noFrames) {
        win.requestAnimationFrame = function (fn) { frames.push({ id: nextId, fn: fn }); return nextId++; };
        win.cancelAnimationFrame = function (id) { frames = frames.filter(function (f) { return f.id !== id; }); };
    }
    if (!options.noObserver) {
        win.ResizeObserver = function (fn) {
            this._fn = fn;
            this._seen = [];
            win._observers.push(this);
        };
        win.ResizeObserver.prototype.observe = function (el) { this._seen.push(el); };
        win.ResizeObserver.prototype.disconnect = function () {
            var i = win._observers.indexOf(this);
            if (i >= 0) { win._observers.splice(i, 1); }
        };
    }
    // extra globals a page under test expects on its window
    Object.keys(options.windowProps || {}).forEach(function (k) { win[k] = options.windowProps[k]; });
    var proxy = strict(win, 'window');
    doc.defaultView = proxy;
    return proxy;
}

// A layout that is easy to reason about: every letter is 8 wide, every line 20
// tall, the gutter 50 wide, the text padded by 8. The scroller is 600 by 300
// and sits at (10, 30) of the page.
function makeLayout(doc, size) {
    var L = {
        view: size || { w: 600, h: 300 }, origin: { x: 10, y: 30 },
        lh: 20, pad: 8, ch: 8, gutter: 50, noteLine: 19,
        // With hostHeight set, the editor's parent has that height (hostPad of
        // it is padding, top and bottom) and the scroller is as tall as the
        // editor. percentWorks says whether "height: 100%" gives the editor
        // that height, as it does in a browser that can work it out. If not,
        // the editor is as tall as its text unless its style carries a height.
        hostHeight: null, hostPad: 0, percentWorks: true
    };
    function has(el, cls) { return el.nodeType === 1 && el.className.split(' ').indexOf(cls) >= 0; }
    function up(el, cls) {
        while (el && !(el.nodeType === 1 && has(el, cls))) { el = el.parentNode; }
        return el;
    }
    function rowsOf(scroller) {
        var found = null;
        (function walk(n) {
            if (found) { return; }
            if (has(n, 'sm-ed-mirror')) { found = n; return; }
            n.childNodes.forEach(walk);
        })(scroller);
        return found ? found.childNodes : [];
    }
    function longest(scroller) {
        var m = 0;
        rowsOf(scroller).forEach(function (r) { m = Math.max(m, r.textContent.length); });
        return m;
    }
    function isHost(el) {
        return el.nodeType === 1 && el.childNodes.some(function (c) { return has(c, 'sm-ed-root'); });
    }
    function wrapHeight(wrap) {
        if (/px$/.test(wrap.style.height)) { return parseFloat(wrap.style.height); }
        if (wrap.style.height !== '') { throw new Error('a height the fake layout does not know: ' + wrap.style.height); }
        if (L.hostHeight === null) { return L.view.h; }
        if (L.percentWorks) { return L.hostHeight - 2 * L.hostPad; }
        return L.pad + rowsOf(wrap).length * L.lh + 2 * L.lh;
    }
    L.metric = function (el, name) {
        if (has(el, 'sm-ed-scroll')) {
            if (name === 'clientWidth') { return L.view.w; }
            if (name === 'clientHeight') { return L.hostHeight === null ? L.view.h : wrapHeight(up(el, 'sm-ed-root')); }
            return 0;
        }
        if (has(el, 'sm-ed-root') && name === 'offsetHeight') { return L.hostHeight === null ? 0 : wrapHeight(el); }
        if (isHost(el) && name === 'clientHeight') { return L.hostHeight === null ? 0 : L.hostHeight; }
        if (has(el, 'sm-ed-gutter') && name === 'offsetWidth') { return L.gutter; }
        if (has(el, 'sm-ed-note') && name === 'offsetHeight') { return L.noteLine * el.childNodes.length; }
        if (has(el, 'sm-ed-line') && name === 'offsetHeight') { return L.lh; }
        return 0;
    };
    L.maxScroll = function (el, name) {
        if (!has(el, 'sm-ed-scroll')) { return 0; }
        if (name === 'scrollTop') {
            return Math.max(0, L.pad + rowsOf(el).length * L.lh + 2 * L.lh - L.metric(el, 'clientHeight'));
        }
        return Math.max(0, L.gutter + L.pad + longest(el) * L.ch + 3 * 13 - L.view.w);
    };
    L.rect = function (el) {
        var r = { left: 0, top: 0, width: 0, height: 0 };
        if (has(el, 'sm-ed-scroll')) {
            r = { left: L.origin.x, top: L.origin.y, width: L.view.w, height: L.metric(el, 'clientHeight') };
        } else if (has(el, 'sm-ed-line')) {
            var scroller = up(el, 'sm-ed-scroll');
            if (scroller) {
                var i = el.parentNode.childNodes.indexOf(el);
                r = {
                    left: L.origin.x + L.gutter - scroller.scrollLeft,
                    top: L.origin.y + L.pad + i * L.lh - scroller.scrollTop,
                    width: 4000, height: L.lh
                };
            }
        }
        r.right = r.left + r.width;
        r.bottom = r.top + r.height;
        return strict(r, 'rect');
    };
    L.rangeRect = function (start, end) {
        if (!start || !end) { throw new Error('range without both ends'); }
        var row = start.node;
        if (!has(row, 'sm-ed-line') || start.offset !== 0) { throw new Error('the range should start at the start of a line'); }
        var col = 0, done = false;
        row.childNodes.forEach(function (n) {
            if (done) { return; }
            var t = n.nodeType === 3 ? n : n.childNodes[0];
            if (t === end.node) { col += end.offset; done = true; } else { col += t ? t.nodeValue.length : 0; }
        });
        if (!done) { throw new Error('the range end is not in the line'); }
        if (end.offset > end.node.nodeValue.length) { throw new Error('range offset past the end of the text'); }
        var rr = L.rect(row);
        var r = { left: rr.left + L.pad, top: rr.top, width: col * L.ch, height: L.lh };
        r.right = r.left + r.width;
        r.bottom = r.top + r.height;
        return strict(r, 'rect');
    };
    L.style = function (el) {
        if (has(el, 'sm-ed-mirror') || has(el, 'sm-ed-line')) {
            return { lineHeight: L.lh + 'px', paddingTop: L.pad + 'px', paddingBottom: (2 * L.lh) + 'px', paddingLeft: L.pad + 'px' };
        }
        if (isHost(el)) {
            return { lineHeight: 'normal', paddingTop: L.hostPad + 'px', paddingBottom: L.hostPad + 'px', paddingLeft: '0px' };
        }
        throw new Error('getComputedStyle of an element the fake layout does not know: ' + el.tagName + '.' + el.className);
    };
    doc._layout = L;
    return L;
}

function makePage(options) {
    var doc = makeDocument();
    var win = makeWindow(doc, options);
    var layout = makeLayout(doc, options && options.size);
    var host = doc.createElement('div');
    doc.body.appendChild(host);
    return { doc: doc, win: win, layout: layout, host: host };
}

module.exports = { makePage: makePage, makeEvent: makeEvent, strict: strict };
