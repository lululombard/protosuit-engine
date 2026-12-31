// Shader maker, the small widgets every panel shares: buttons, slider rows,
// colour rows, dialogs, menus, toasts.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var el = util.el;
    var ui = SM.ui = SM.ui || {};

    SM.strings.add('en', {
        'common.ok': 'OK',
        'common.cancel': 'Cancel',
        'common.close': 'Close',
        'common.left': 'Left fin',
        'common.right': 'Right fin'
    });

    // ---- icons: one path each, drawn as lines on a 24 by 24 grid
    var ICONS = {
        play: 'M7 5l12 7-12 7z',
        pause: 'M8 5v14M16 5v14',
        restart: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
        plus: 'M12 5v14M5 12h14',
        trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
        copy: 'M9 9h10v11H9zM5 15V4h10',
        up: 'M12 19V5M6 11l6-6 6 6',
        down: 'M12 5v14M6 13l6 6 6-6',
        eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
        eyeOff: 'M3 3l18 18M10.6 5.2A9.7 9.7 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.5 6.6A17 17 0 0 0 2 12s4 7 10 7a9.5 9.5 0 0 0 4-.9',
        undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
        redo: 'M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
        open: 'M3 7v12h18V9h-9l-2-2z',
        save: 'M5 4h11l3 3v13H5zM8 4v6h7V4M8 20v-6h8v6',
        fresh: 'M6 3h9l4 4v14H6zM14 3v5h5M12 11v6M9 14h6',
        edit: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
        more: 'M5 12h.01M12 12h.01M19 12h.01',
        link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2',
        unlink: 'M10 14a4 4 0 0 0 5.7 0l1-1M14 10a4 4 0 0 0-5.7 0l-1 1M17 7l1.5-1.5M7 17l-1.5 1.5M4 4l16 16',
        warning: 'M12 3l10 18H2zM12 10v5M12 18h.01',
        error: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM9 9l6 6M15 9l-6 6',
        info: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 11v6M12 7.5h.01',
        close: 'M6 6l12 12M18 6L6 18',
        code: 'M9 7l-5 5 5 5M15 7l5 5-5 5',
        layers: 'M12 3l9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
        reset: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
        chevron: 'M9 6l6 6-6 6',
        sound: 'M4 10v4h4l5 4V6L8 10zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
        mute: 'M4 10v4h4l5 4V6L8 10zM16.5 9.5l5 5M21.5 9.5l-5 5',
        mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM6 11a6 6 0 0 0 12 0M12 17v4',
        hand: 'M8 12V5a1.5 1.5 0 0 1 3 0v6M11 10V4a1.5 1.5 0 0 1 3 0v6M14 10V5.5a1.5 1.5 0 0 1 3 0V13M17 9.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-5-3l-3-5a1.5 1.5 0 0 1 2.5-1.6L8 13',
        fins: 'M7 12a4 4 0 1 0 .01 0M17 12a4 4 0 1 0 .01 0',
        check: 'M5 12l5 5 9-10',
        sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
        palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-.5-1.5-.5-2.5S14 15 15 15h2a4 4 0 0 0 4-4c0-4.4-4-8-9-8zM7.5 11h.01M10 7.5h.01M14.5 7.5h.01',
        file: 'M6 3h9l4 4v14H6zM14 3v5h5',
        download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
        music: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-3-3 3 3 0 0 1 3 3zM19 16a3 3 0 1 1-3-3 3 3 0 0 1 3 3z'
    };
    ui.icons = ICONS;

    var SVG = 'http://www.w3.org/2000/svg';

    ui.icon = function (name, extraClass) {
        var svg = document.createElementNS(SVG, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('class', 'sm-icon' + (extraClass ? ' ' + extraClass : ''));
        svg.setAttribute('aria-hidden', 'true');
        var path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', ICONS[name] || name || '');
        svg.appendChild(path);
        return svg;
    };

    // {label, icon, title, onclick, kind: 'primary'|'ghost'|'danger', small, disabled}
    ui.button = function (o) {
        var b = el('button', {
            type: 'button',
            class: 'sm-btn' + (o.kind ? ' sm-btn-' + o.kind : '') + (o.small ? ' sm-btn-small' : '') +
                (o.label ? '' : ' sm-btn-icon'),
            title: o.title || null,
            'aria-label': o.label ? null : (o.title || null),
            disabled: o.disabled || null,
            onclick: o.onclick
        });
        if (o.icon) { b.appendChild(ui.icon(o.icon)); }
        if (o.label) { b.appendChild(el('span', { text: o.label })); }
        return b;
    };

    function decimalsOf(step) {
        if (!step || step >= 1) { return 0; }
        var s = String(step);
        var i = s.indexOf('.');
        if (s.indexOf('e-') >= 0) { return Math.min(6, parseInt(s.split('e-')[1], 10)); }
        return i < 0 ? 0 : Math.min(6, s.length - i - 1);
    }

    function show(value, step) {
        if (typeof value !== 'number' || !isFinite(value)) { return ''; }
        var d = Math.max(decimalsOf(step), 0);
        return String(parseFloat(value.toFixed(Math.max(d, 2))));
    }

    // A labelled slider with a number box.
    // {label, help, min, max, step, value, integer, onInput(value), onCommit(value), trailing: [elements]}
    // Returns the row element, with setValue(v) and setRange(min, max, step).
    ui.slider = function (o) {
        var min = o.min, max = o.max, step = o.step || 0.01;
        var range = el('input', { type: 'range', class: 'sm-range', min: min, max: max, step: step, 'aria-label': o.label });
        var box = el('input', { type: 'number', class: 'sm-num', step: step, 'aria-label': o.label });
        var busy = false;
        var last = 0;

        function put(v) {
            last = v;
            range.value = String(util.clamp(v, parseFloat(range.min), parseFloat(range.max)));
            if (document.activeElement !== box) { box.value = show(v, step); }
        }

        function read(text) {
            var v = parseFloat(text);
            if (!isFinite(v)) { return null; }
            return o.integer ? Math.round(v) : v;
        }

        range.addEventListener('input', function () {
            var v = read(range.value);
            if (v === null) { return; }
            busy = true;
            last = v;
            box.value = show(v, step);
            if (o.onInput) { o.onInput(v); }
        });
        range.addEventListener('change', function () {
            busy = false;
            var v = read(range.value);
            if (v !== null && o.onCommit) { o.onCommit(v); }
        });
        // a drag that ends where it began fires no change event
        ['pointerup', 'blur'].forEach(function (name) {
            range.addEventListener(name, function () { busy = false; });
        });
        box.addEventListener('change', function () {
            var v = read(box.value);
            if (v === null) { return; }
            // a number typed in the box may sit outside the slider, then the slider grows
            if (v < parseFloat(range.min)) { range.min = String(v); }
            if (v > parseFloat(range.max)) { range.max = String(v); }
            range.value = String(v);
            last = v;
            if (o.onInput) { o.onInput(v); }
            if (o.onCommit) { o.onCommit(v); }
        });
        // half typed numbers don't stay behind
        box.addEventListener('blur', function () { box.value = show(last, step); });

        var label = el('label', { class: 'sm-row-label', title: o.help || null, text: o.label });
        var row = el('div', { class: 'sm-row sm-row-slider' }, [label, range, box].concat(o.trailing || []));
        row.setValue = function (v) {
            if (typeof v !== 'number') { return; }
            if (busy && document.activeElement === range) { return; }
            put(v);
        };
        row.setRange = function (lo, hi, st) {
            min = lo; max = hi; step = st || step;
            range.min = String(lo); range.max = String(hi); range.step = String(step);
            box.step = String(step);
        };
        row.setLabel = function (text, help) {
            label.textContent = text;
            label.title = help || '';
        };
        put(typeof o.value === 'number' ? o.value : 0);
        return row;
    };

    // A labelled colour. value is [r, g, b] in 0..1.
    // {label, help, value, onInput(rgb), trailing}
    ui.colour = function (o) {
        var input = el('input', { type: 'color', class: 'sm-colour', 'aria-label': o.label });
        var hex = el('span', { class: 'sm-colour-hex' });
        function put(rgb) {
            var h = util.rgbToHex(rgb);
            input.value = h;
            hex.textContent = h;
        }
        input.addEventListener('input', function () {
            hex.textContent = input.value;
            if (o.onInput) { o.onInput(util.hexToRgb(input.value)); }
        });
        var row = el('div', { class: 'sm-row sm-row-colour' }, [
            el('label', { class: 'sm-row-label', title: o.help || null, text: o.label }), input, hex
        ].concat(o.trailing || []));
        row.setValue = function (rgb) {
            if (!Array.isArray(rgb) || input.value === util.rgbToHex(rgb)) { return; }
            put(rgb);
        };
        put(Array.isArray(o.value) ? o.value : [1, 1, 1]);
        return row;
    };

    // {label, help, value, onChange(bool)}
    ui.toggle = function (o) {
        var input = el('input', { type: 'checkbox', class: 'sm-check' });
        input.checked = !!o.value;
        input.addEventListener('change', function () { if (o.onChange) { o.onChange(input.checked); } });
        var row = el('label', { class: 'sm-row sm-row-toggle', title: o.help || null }, [
            input, el('span', { text: o.label })
        ]);
        row.setValue = function (v) { input.checked = !!v; };
        return row;
    };

    // {label, help, value, options: [{value, label}], onChange(value)}
    ui.select = function (o) {
        var sel = el('select', { class: 'sm-select', 'aria-label': o.label || null });
        (o.options || []).forEach(function (opt) {
            var node = el('option', { value: opt.value, text: opt.label });
            if (opt.disabled) { node.disabled = true; }
            sel.appendChild(node);
        });
        sel.value = o.value;
        sel.addEventListener('change', function () { if (o.onChange) { o.onChange(sel.value); } });
        var row = o.label
            ? el('div', { class: 'sm-row sm-row-select' }, [
                el('label', { class: 'sm-row-label', title: o.help || null, text: o.label }), sel])
            : sel;
        row.setValue = function (v) { sel.value = v; };
        row.input = sel;
        return row;
    };

    // {label, help, value, placeholder, onChange(text), onInput(text), mono}
    ui.text = function (o) {
        var input = el('input', {
            type: 'text', class: 'sm-text' + (o.mono ? ' sm-mono' : ''), placeholder: o.placeholder || null,
            spellcheck: 'false', 'aria-label': o.label || null
        });
        input.value = o.value === undefined || o.value === null ? '' : String(o.value);
        input.addEventListener('change', function () { if (o.onChange) { o.onChange(input.value); } });
        input.addEventListener('input', function () { if (o.onInput) { o.onInput(input.value); } });
        var row = o.label
            ? el('div', { class: 'sm-row sm-row-text' }, [
                el('label', { class: 'sm-row-label', title: o.help || null, text: o.label }), input])
            : input;
        row.setValue = function (v) { if (document.activeElement !== input) { input.value = v; } };
        row.input = input;
        return row;
    };

    // A titled block of a side panel. {title, actions: [elements], hint}
    // Returns {el, body, setTitle}
    ui.section = function (o) {
        var title = el('h2', { class: 'sm-section-title', text: o.title });
        var head = el('div', { class: 'sm-section-head' }, [title].concat(o.actions || []));
        var body = el('div', { class: 'sm-section-body' });
        var node = el('section', { class: 'sm-section' + (o.class ? ' ' + o.class : '') }, [head, body]);
        if (o.hint) { body.appendChild(el('p', { class: 'sm-hint', text: o.hint })); }
        return { el: node, body: body, head: head, setTitle: function (t) { title.textContent = t; } };
    };

    // ---- dialog. {title, body: element, actions: [{label, kind, onclick}], wide, onClose}
    // An action's onclick may return false to keep the dialog open.
    var openDialogs = [];

    // While a dialog is open, the Tab key stays inside it.
    function shieldPage() {
        ['sm-top', 'sm-work'].forEach(function (id) {
            var node = document.getElementById(id);
            if (node) { node.inert = openDialogs.length > 0; }
        });
    }

    ui.dialog = function (o) {
        var host = document.getElementById('sm-dialogs') || document.body;
        var panel = el('div', { class: 'sm-dialog' + (o.wide ? ' sm-dialog-wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title });
        var back = el('div', { class: 'sm-dialog-back' }, [panel]);
        var api = { el: panel, close: close };
        var lastFocus = document.activeElement;

        function close() {
            var i = openDialogs.indexOf(api);
            if (i < 0) { return; }
            openDialogs.splice(i, 1);
            shieldPage();
            if (back.parentNode) { back.parentNode.removeChild(back); }
            if (o.onClose) { o.onClose(); }
            if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* gone */ } }
        }

        var closeBtn = ui.button({ icon: 'close', title: SM.t('common.close'), kind: 'ghost', onclick: close });
        panel.appendChild(el('div', { class: 'sm-dialog-head' }, [el('h2', { text: o.title }), closeBtn]));
        var body = el('div', { class: 'sm-dialog-body' }, o.body ? [o.body] : []);
        panel.appendChild(body);
        if (o.actions && o.actions.length) {
            panel.appendChild(el('div', { class: 'sm-dialog-actions' }, o.actions.map(function (a) {
                return ui.button({
                    label: a.label, kind: a.kind, icon: a.icon, onclick: function () {
                        var keep = a.onclick ? a.onclick() : undefined;
                        if (keep !== false) { close(); }
                    }
                });
            })));
        }
        back.addEventListener('mousedown', function (e) { if (e.target === back) { close(); } });
        host.appendChild(back);
        openDialogs.push(api);
        shieldPage();
        var first = panel.querySelector('input, select, textarea, button.sm-btn-primary') || closeBtn;
        // a long one opens at its top, even when the button that gets the keyboard is at its end
        if (first && first.focus) { first.focus({ preventScroll: true }); }
        api.body = body;
        return api;
    };

    if (typeof document !== 'undefined') {
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                if (closeMenu()) { e.preventDefault(); return; }
                if (openDialogs.length) {
                    e.preventDefault();
                    openDialogs[openDialogs.length - 1].close();
                }
            }
        });
    }

    // A yes or no question. Resolves true or false.
    // {title, message, ok, cancel, danger}
    ui.confirm = function (o) {
        return new Promise(function (resolve) {
            var answered = false;
            ui.dialog({
                title: o.title,
                body: el('p', { class: 'sm-dialog-text', text: o.message }),
                onClose: function () { if (!answered) { resolve(false); } },
                actions: [
                    { label: o.cancel || SM.t('common.cancel'), kind: 'ghost', onclick: function () { answered = true; resolve(false); } },
                    { label: o.ok || SM.t('common.ok'), kind: o.danger ? 'danger' : 'primary', onclick: function () { answered = true; resolve(true); } }
                ]
            });
        });
    };

    // ---- toast: a short message at the bottom. level: 'info', 'good', 'warning', 'error'
    ui.toast = function (message, level) {
        var host = document.getElementById('sm-toasts');
        if (!host) {
            host = el('div', { id: 'sm-toasts', 'aria-live': 'polite' });
            document.body.appendChild(host);
        }
        var node = el('div', { class: 'sm-toast sm-toast-' + (level || 'info'), text: message });
        host.appendChild(node);
        var ms = level === 'error' ? 9000 : 4500;
        setTimeout(function () {
            node.classList.add('sm-toast-out');
            setTimeout(function () { if (node.parentNode) { node.parentNode.removeChild(node); } }, 300);
        }, ms);
        node.addEventListener('click', function () { if (node.parentNode) { node.parentNode.removeChild(node); } });
    };

    // ---- menu: a short list that pops next to a button.
    // items: [{label, icon, onclick, danger, disabled, checked, hint}] or the string 'line'
    var menuNode = null;
    var menuAnchor = null;

    function closeMenu() {
        if (!menuNode) { return false; }
        if (menuNode.parentNode) { menuNode.parentNode.removeChild(menuNode); }
        menuNode = null;
        if (menuAnchor && menuAnchor.focus) { try { menuAnchor.focus(); } catch (e) { /* gone */ } }
        menuAnchor = null;
        return true;
    }

    ui.menu = function (anchor, items) {
        if (menuNode && menuAnchor === anchor) { closeMenu(); return null; }
        closeMenu();
        var list = el('div', { class: 'sm-menu', role: 'menu' });
        list.addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') { return; }
            e.preventDefault();
            var all = Array.prototype.slice.call(list.querySelectorAll('button:not([disabled])'));
            var at = all.indexOf(document.activeElement);
            var next = all[(at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length];
            if (next) { next.focus(); }
        });
        items.forEach(function (it) {
            if (it === 'line') { list.appendChild(el('div', { class: 'sm-menu-line' })); return; }
            var b = el('button', {
                type: 'button', role: it.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
                'aria-checked': it.checked === undefined ? null : String(!!it.checked),
                class: 'sm-menu-item' + (it.danger ? ' sm-menu-danger' : '') + (it.checked ? ' sm-menu-checked' : ''),
                disabled: it.disabled || null,
                title: it.hint || null,
                onclick: function () { closeMenu(); if (it.onclick) { it.onclick(); } }
            }, [it.icon ? ui.icon(it.icon) : el('span', { class: 'sm-menu-gap' }), el('span', { text: it.label })]);
            list.appendChild(b);
        });
        document.body.appendChild(list);
        var r = anchor.getBoundingClientRect();
        var w = list.offsetWidth, h = list.offsetHeight;
        var x = Math.min(r.left, window.innerWidth - w - 8);
        var y = r.bottom + 4;
        if (y + h > window.innerHeight - 8) { y = Math.max(8, r.top - h - 4); }
        list.style.left = Math.max(8, x) + 'px';
        list.style.top = y + 'px';
        menuNode = list;
        menuAnchor = anchor;
        var first = list.querySelector('button:not([disabled])');
        if (first) { first.focus(); }
        setTimeout(function () {
            if (menuNode !== list) { return; }
            document.addEventListener('mousedown', function away(e) {
                if (menuNode !== list) { document.removeEventListener('mousedown', away); return; }
                if (menuAnchor && menuAnchor.contains(e.target)) { return; }
                if (!list.contains(e.target)) { document.removeEventListener('mousedown', away); closeMenu(); }
            });
        }, 0);
        return { close: closeMenu };
    };

    // ---- tabs. {tabs: [{id, label, badge}], value, onSelect(id)}
    // Returns the tab strip, with select(id) and setBadge(id, text, level).
    ui.tabs = function (o) {
        var buttons = {};
        var current = o.value || (o.tabs[0] && o.tabs[0].id);
        var strip = el('div', { class: 'sm-tabs', role: 'tablist' });
        o.tabs.forEach(function (t) {
            var badge = el('span', { class: 'sm-tab-badge' });
            var b = el('button', {
                type: 'button', role: 'tab', class: 'sm-tab',
                onclick: function () { strip.select(t.id); if (o.onSelect) { o.onSelect(t.id); } }
            }, [el('span', { text: t.label }), badge]);
            buttons[t.id] = { button: b, badge: badge };
            strip.appendChild(b);
        });
        strip.addEventListener('keydown', function (e) {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') { return; }
            var ids = o.tabs.map(function (t) { return t.id; })
                .filter(function (id) { return !buttons[id].button.disabled; });
            var at = ids.indexOf(current);
            var next = ids[(at + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
            if (!next || next === current) { return; }
            e.preventDefault();
            strip.select(next);
            buttons[next].button.focus();
            if (o.onSelect) { o.onSelect(next); }
        });
        strip.select = function (id) {
            current = id;
            Object.keys(buttons).forEach(function (k) {
                buttons[k].button.classList.toggle('sm-tab-on', k === id);
                buttons[k].button.setAttribute('aria-selected', k === id ? 'true' : 'false');
            });
        };
        strip.value = function () { return current; };
        strip.setBadge = function (id, text, level) {
            var b = buttons[id];
            if (!b) { return; }
            b.badge.textContent = text || '';
            b.badge.className = 'sm-tab-badge' + (text ? ' sm-tab-badge-on sm-tab-badge-' + (level || 'info') : '');
        };
        strip.select(current);
        return strip;
    };

    // Empties a node.
    ui.clear = function (node) {
        while (node.firstChild) { node.removeChild(node.firstChild); }
        return node;
    };
})(typeof window !== 'undefined' ? window : globalThis);
