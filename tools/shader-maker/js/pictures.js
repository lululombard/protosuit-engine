// Shader maker, small round pictures of animations, for the lists to pick from.
//
// A second pretend suit draws them out of sight, one at a time, and only the
// ones a person can see. It is put away when there is nothing left to draw.
(function (root) {
    'use strict';

    var SM = root.SM = root.SM || {};
    var pictures = SM.pictures = {};

    var SIZE = 192;             // pixels, about twice what is shown
    var SECONDS = 2.15;         // how far into the animation, just after a beat
    var STEPS = 64;             // frames on the way there, for what builds up: trails and sound
    var IDLE_MS = 8000;         // the suit is put away when it had nothing to do for this long

    var queue = [];             // {host, id, make}
    var drawn = {};             // id -> the picture
    var suit = null;
    var source = null;
    var canvas = null;
    var busy = false;
    var idle = null;
    var broken = false;         // no WebGL2, or the browser has no more of it to give
    var watcher = null;

    function open() {
        if (suit || broken) { return !!suit; }
        try {
            canvas = document.createElement('canvas');
            suit = SM.suit.create(canvas, { gap: 0 });
        } catch (e) {
            suit = null;
            broken = true;
            return false;
        }
        var spectrum = new SM.audio.Spectrum(SM.store.state.engine.audio || SM.audio.settingsFromConfig(undefined));
        source = SM.audio.createSource();
        source.setMode('music');
        suit.setAudio(function (clock) {
            source.sync(clock, true, 1);
            spectrum.advance(clock, function (t) { return source.read(t); });
            return spectrum.texture;
        });
        // a whole video for one small picture is too much to ask
        suit.setResourceLoader(function (res) { return res.type === 'video' ? Promise.resolve(null) : SM.files.loadResource(res); });
        return true;
    }

    function close() {
        idle = null;
        if (!suit || busy) { return; }
        var gl = canvas.getContext('webgl2');
        var end = gl && gl.getExtension('WEBGL_lose_context');
        suit.dispose();
        source.dispose();
        if (end) { end.loseContext(); }
        suit = source = canvas = null;
    }

    function wait(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }

    // the images of the animation that is loaded, or a second and a half of patience
    function loaded(tries) {
        var waiting = suit.inspect().resources.some(function (r) { return r.state === 'loading'; });
        return waiting && tries > 0 ? wait(50).then(function () { return loaded(tries - 1); }) : Promise.resolve();
    }

    function draw(made) {
        var state = suit.state;
        var pv = SM.doc.preview(made.text);
        state.clearExtras();
        pv.knobs.forEach(function (k) { state.setExtra(k.uniform, k.value); });
        var result = suit.setProgram({ source: pv.source, animation: SM.ui.preview.withSound(made.animation), keep: false });
        if (!result.ok) { return Promise.resolve(null); }
        return loaded(30).then(function () {
            var buildsUp = suit.inspect().feedback || result.active.some(function (u) { return u.name === 'iChannel0'; });
            var steps = buildsUp ? STEPS : 1;
            state.restart();
            source.rewind(state.clock.elapsed());
            for (var i = 0; i < steps; i++) {
                state.clock.tick(SECONDS / steps);
                suit.drawOnce();
            }
            var fin = suit.finRect('right');
            var picture = document.createElement('canvas');
            picture.width = picture.height = SIZE;
            var ctx = picture.getContext('2d');
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(canvas, fin.x, fin.y, fin.w, fin.h, 0, 0, SIZE, SIZE);
            return picture;
        });
    }

    function put(host, picture) {
        var copy = document.createElement('canvas');
        copy.width = copy.height = SIZE;
        copy.getContext('2d').drawImage(picture, 0, 0);
        host.textContent = '';
        host.appendChild(copy);
        host.classList.add('sm-shot-ready');
    }

    function next() {
        if (busy) { return; }
        var job = queue.shift();
        while (job && !job.host.isConnected) { job = queue.shift(); }
        if (idle) { clearTimeout(idle); idle = null; }
        if (!job) {
            if (suit) { idle = setTimeout(close, IDLE_MS); }
            return;
        }
        if (drawn[job.id]) { put(job.host, drawn[job.id]); next(); return; }
        if (!open()) { queue = []; return; }
        busy = true;
        Promise.resolve().then(job.make).then(draw).then(function (picture) {
            if (!picture) { return; }
            drawn[job.id] = picture;
            put(job.host, picture);
        }).catch(function () {
            // a list without this picture is still a list
        }).then(function () { return wait(0); }).then(function () {
            busy = false;
            next();
        });
    }

    function seen(entries) {
        entries.forEach(function (e) {
            if (!e.isIntersecting) { return; }
            watcher.unobserve(e.target);
            queue.push(e.target.smShot);
        });
        next();
    }

    // Puts the picture of an animation in host once a person can see host.
    // make() gives {text, animation}, or a promise of it. It is only called when
    // the picture has to be drawn. id tells pictures apart.
    pictures.show = function (host, id, make) {
        if (drawn[id]) { put(host, drawn[id]); return; }
        if (broken || typeof root.IntersectionObserver !== 'function') { return; }
        if (!watcher) { watcher = new root.IntersectionObserver(seen, { rootMargin: '60px' }); }
        host.smShot = { host: host, id: id, make: make };
        watcher.observe(host);
    };

    // The pictures whose id starts like this are not right any more.
    pictures.forget = function (start) {
        Object.keys(drawn).forEach(function (id) { if (id.indexOf(start) === 0) { delete drawn[id]; } });
    };
})(typeof window !== 'undefined' ? window : globalThis);
