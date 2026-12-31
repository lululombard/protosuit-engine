// Tests for js/suit-state.js. Run with: node tests/test_suit_state.js
// Every expected number is worked out by hand in the comment next to it.
'use strict';

var assert = require('assert');
var path = require('path');
var S = require(path.join(__dirname, '..', 'js', 'suit-state.js'));

var checks = 0;

function eq(got, want, what) {
    checks += 1;
    assert.strictEqual(got, want, what);
}

function same(got, want, what) {
    checks += 1;
    assert.deepStrictEqual(got, want, what);
}

function near(got, want, what, tol) {
    checks += 1;
    tol = tol === undefined ? 1e-9 : tol;
    assert.ok(typeof got === 'number' && Math.abs(got - want) <= tol, (what || 'value') + ': got ' + got + ', want ' + want);
}

function nearList(got, want, what, tol) {
    checks += 1;
    tol = tol === undefined ? 1e-9 : tol;
    assert.ok(Array.isArray(got) && got.length === want.length, (what || 'list') + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
    for (var i = 0; i < want.length; i++) {
        assert.ok(Math.abs(got[i] - want[i]) <= tol, (what || 'list') + ': got ' + JSON.stringify(got) + ', want ' + JSON.stringify(want));
    }
}

function group(name, fn) {
    fn();
    console.log('ok  ' + name);
}

// ---- small builders

function num(name, value, more) {
    return Object.assign({ name: name, perFin: false, type: 'float', value: value, min: 0, max: 1, step: 0.01 }, more || {});
}

function colour(name, value, more) {
    return Object.assign({ name: name, perFin: false, type: 'vec3', value: value, min: 0, max: 1, step: 0.01 }, more || {});
}

function perFin(name, left, right) {
    return { name: name, perFin: true, left: left, right: right };
}

function anim(uniforms, more) {
    return Object.assign({
        key: 'test', name: 'Test', emoji: '', type: 'base', leftShader: 'test.glsl', rightShader: 'test.glsl',
        renderScale: 1, transitionShader: undefined, resources: [], uniforms: uniforms
    }, more || {});
}

// act('float speed', 'vec3 tint') -> the active uniforms of a linked program, the same on both fins
function act() {
    var list = Array.prototype.slice.call(arguments).map(function (s) {
        var p = s.split(' ');
        return { name: p[1], type: p[0] };
    });
    return { left: list, right: list.slice() };
}

function make(options) {
    return S.create(Object.assign({ epoch: 1000 }, options || {}));
}

// one frame after the clock moved by dt
function step(st, dt) {
    st.clock.tick(dt);
    return st.frame();
}

var ALL_BUILTINS = ['iTime', 'frame', 'iResolution', 'iBoop', 'iBoopTime', 'iFace', 'iFacePrev', 'iFaceTime',
    'iSensors', 'iSystem', 'iDate'];

// ---- the checks

group('the listed API is all there', function () {
    var st = make();
    ['load', 'relink', 'restart', 'setValue', 'setExtra', 'resetValues', 'press', 'release', 'setFace',
        'setSensors', 'setSystem', 'setDate', 'setExternalColor', 'setMusicClock', 'setRenderScale', 'frame',
        'inspect'].forEach(function (name) {
        eq(typeof st[name], 'function', 'st.' + name);
    });
    ['now', 'elapsed', 'pause', 'resume', 'setSpeed', 'tick'].forEach(function (name) {
        eq(typeof st.clock[name], 'function', 'st.clock.' + name);
    });
    eq(st.clock.paused, false, 'clock.paused');
    eq(st.clock.speed, 1, 'clock.speed');
    eq(global.SM.suitState, S, 'SM.suitState is what the file exports');

    // nothing loaded: nothing to draw, and it says why
    var f = st.frame();
    same(f, {
        size: 720,
        mirror: { on: false, flip: false, reason: 'empty' },
        fins: { left: { draw: false, builtins: {}, values: {} }, right: { draw: false, builtins: {}, values: {} } },
        readEvents: false,
        redraw: false
    }, 'frame before load');
    same(Object.keys(st.inspect()).slice(0, 7), ['time', 'frame', 'boop', 'boopTime', 'sums', 'effective', 'beats'], 'inspect keys');
    same(st.inspect().sums, { left: {}, right: {} }, 'no sums yet');

    // every mirror reason has a sentence
    S.mirrorReasons.forEach(function (r) {
        var key = 'suitState.mirror.' + r;
        checks += 1;
        assert.notStrictEqual(global.SM.t(key), key, 'a sentence for ' + r);
    });
});

group('clock: starts at the epoch and only moves through tick', function () {
    var st = make({ epoch: 1000 });
    eq(st.clock.now(), 1000, 'now at the start');
    eq(st.clock.elapsed(), 0, 'elapsed at the start');
    eq(st.clock.tick(0.5), 0.5, 'tick says how far it moved');
    eq(st.clock.now(), 1000.5, 'now after 0.5 s');
    st.clock.setSpeed(2);
    eq(st.clock.speed, 2, 'speed');
    st.clock.tick(0.25);                       // 0.25 real seconds at double speed = 0.5
    eq(st.clock.now(), 1001, 'double speed');
    st.clock.pause();
    eq(st.clock.paused, true, 'paused');
    eq(st.clock.tick(1), 0, 'a paused clock does not move');
    eq(st.clock.now(), 1001, 'still 1001');
    st.clock.resume();
    st.clock.tick(0.25);
    eq(st.clock.now(), 1001.5, 'moves again');
    eq(st.clock.elapsed(), 1.5, 'elapsed');
    st.clock.tick(-3);
    st.clock.tick(NaN);
    st.clock.tick('1');
    eq(st.clock.now(), 1001.5, 'time never runs back');
    st.clock.setSpeed(-1);                     // no running backwards either
    eq(st.clock.speed, 0, 'speed is never negative');
    eq(st.clock.tick(1), 0, 'speed 0 stands still');

    // without an epoch it starts at the real time
    var before = Date.now() / 1000;
    var real = S.create().clock.now();
    var after = Date.now() / 1000;
    checks += 1;
    assert.ok(real >= before && real <= after, 'starts at the real epoch time');
});

group('iTime, frame and the picture size', function () {
    var st = make();
    st.clock.tick(5);                          // the suit has been up for a while
    st.load({ animation: anim([]), active: act('float iTime', 'int frame', 'vec2 iResolution') });
    var f = st.frame();
    same(Object.keys(f.fins.right.builtins), ALL_BUILTINS, 'all the built-ins, in the engine order');
    eq(f.fins.right.builtins.iTime, 0, 'iTime starts at 0 with the animation');
    eq(f.fins.right.builtins.frame, 0, 'first frame is 0');
    same(f.fins.right.builtins.iResolution, [720, 720], 'iResolution');
    eq(f.size, 720, 'size');
    same(f.fins.right.values, {}, 'no settings');

    f = step(st, 0.1);
    eq(f.fins.right.builtins.iTime, 0.10000000149011612, 'iTime is a 32 bit float: 0.1 becomes 0.100000001490116');
    eq(f.fins.right.builtins.frame, 1, 'frame 1');
    f = step(st, 0.2);
    eq(f.fins.right.builtins.iTime, 0.30000001192092896, '0.3 becomes 0.300000011920929');
    eq(f.fins.right.builtins.frame, 2, 'frame 2');

    st.restart();
    f = st.frame();
    eq(f.fins.right.builtins.iTime, 0, 'restart puts iTime back to 0');
    eq(f.fins.right.builtins.frame, 0, 'and the frame counter');

    // the picture is trunc(720 * scale) wide. 720 * 0.7 = 503.99999999999994, so 503 and not 504.
    eq(S.renderSize(0.7), 503, '0.7');
    eq(S.renderSize(0.9), 648, '0.9');
    eq(S.renderSize(0.75), 540, '0.75');
    eq(S.renderSize(0.5), 360, '0.5');
    eq(S.renderSize(1), 720, '1');
    st.setRenderScale(0.7);
    f = step(st, 0.25);
    eq(f.size, 503, 'frame size at 0.7');
    same(f.fins.right.builtins.iResolution, [503, 503], 'iResolution at 0.7');
    eq(f.fins.right.builtins.iTime, 0.25, 'a new scale leaves the time alone');
    eq(f.fins.right.builtins.frame, 1, 'and the frame counter');
    eq(st.renderSize(), 503, 'st.renderSize');
    st.setRenderScale(0);
    st.setRenderScale(-1);
    st.setRenderScale(NaN);
    eq(st.renderScale(), 0.7, 'a scale that makes no sense is ignored');

    // an animation brings its own render scale (SM.config always gives one, 1 when the file has none)
    st.load({ animation: anim([], { renderScale: 0.75 }), active: act() });
    eq(st.frame().size, 540, 'render scale of the animation');
    st.relink({ animation: anim([], { renderScale: 0.5 }), active: act() });
    eq(st.frame().size, 360, 'a relink takes it too');
    st.load({ animation: anim([], { renderScale: undefined }), active: act() });
    eq(st.frame().size, 360, 'an animation that says nothing leaves the scale alone');
    st.load({ animation: anim([]), active: act() });
    eq(st.frame().size, 720, 'back to 1');
});

group('boop blend: a 0.5 s ease that restarts from where it is', function () {
    // ease: a = elapsed / 0.5 (1 at most), blend = a * a * (3 - 2 * a)
    var st = make();
    st.load({ animation: anim([]), active: act('float iBoop') });
    function boop(dt) { return step(st, dt).fins.right.builtins.iBoop; }
    eq(boop(0), 0, 'not booped');
    eq(boop(3), 0, 'still not');
    st.press();
    eq(boop(0), 0, 'the very instant of the press');
    eq(boop(0.125), 0.15625, 'a = 0.25: 0.0625 * 2.5 = 0.15625');
    eq(boop(0.125), 0.5, 'a = 0.5: 0.25 * 2 = 0.5');
    eq(boop(0.125), 0.84375, 'a = 0.75: 0.5625 * 1.5 = 0.84375');
    eq(boop(0.125), 1, 'a = 1');
    eq(boop(1), 1, 'stays at 1 while held');
    st.release();
    eq(boop(0.125), 0.84375, 'falling: 1 - 0.15625');
    eq(boop(0.125), 0.5, 'falling: 1 - 0.5');
    eq(boop(0.25), 0, 'down after 0.5 s');

    // a release in the middle of the rise falls from where the blend was
    st = make();
    st.load({ animation: anim([]), active: act('float iBoop') });
    st.press();
    eq(boop(0.25), 0.5, 'half way up');
    st.release();
    eq(boop(0), 0.5, 'no jump at the release');
    eq(boop(0.125), 0.421875, '0.5 + (0 - 0.5) * 0.15625');
    eq(boop(0.125), 0.25, '0.5 + (0 - 0.5) * 0.5');
    st.press();                                // and a press in the middle of the fall rises from there
    eq(boop(0.25), 0.625, '0.25 + (1 - 0.25) * 0.5');
    eq(boop(0.25), 1, 'up');
    eq(st.inspect().boop, 1, 'inspect shows it');

    // the same value on both fins
    st = make({ mirrorMode: 'off' });
    st.load({ animation: anim([]), active: act('float iBoop') });
    st.press();
    var f = step(st, 0.25);
    eq(f.fins.left.builtins.iBoop, 0.5, 'left');
    eq(f.fins.right.builtins.iBoop, 0.5, 'right');
});

group('iBoopTime: -1 at first, then seconds since the boop started, 0.6 s debounce', function () {
    var st = make();
    st.load({ animation: anim([]), active: act('float iBoopTime') });
    function since(dt) { return step(st, dt).fins.right.builtins.iBoopTime; }
    eq(since(2), -1, 'never booped');
    eq(st.inspect().boopTime, -1, 'inspect says so too');
    st.press();                                // boop 1 starts at t = 2
    eq(since(0), 0, 'starts at 0');
    eq(since(0.5), 0.5, 'counts');
    st.release();                              // ends at t = 2.5
    eq(since(1), 1.5, 'keeps counting after the release');
    st.press();                                // t = 3.5, 1 s after the end: a new boop
    eq(since(0), 0, 'a press 1 s later starts again');
    eq(since(0.25), 0.25, 'counts');
    st.release();                              // ends at t = 3.75
    st.clock.tick(0.5);
    st.press();                                // t = 4.25, 0.5 s after the end: the same boop
    eq(since(0), 0.75, 'a press 0.5 s later is the same boop: 4.25 - 3.5');
    st.press();                                // pressing while pressed is nothing
    eq(since(0.25), 1, 'still counting');
    st.release();                              // ends at t = 4.5
    st.clock.tick(0.625);
    st.press();                                // 0.625 s later: more than 0.6, a new boop
    eq(since(0), 0, '0.625 s is long enough');

    // exactly 0.6 s is not "more than 0.6 s"
    st = make();
    st.load({ animation: anim([]), active: act('float iBoopTime') });
    st.press();
    st.release();                              // started and ended at t = 0
    st.clock.tick(0.6);
    st.press();
    eq(since(0), 0.6000000238418579, 'same boop at exactly 0.6 s (0.6 as a 32 bit float)');

    // extra: back to never booped
    st.resetBoop();
    eq(since(1), -1, 'resetBoop');
    eq(st.frame().fins.right.builtins.iBoop, 0, 'and the blend is 0');
});

group('faces, sensors, system', function () {
    var st = make();
    st.clock.tick(2);
    st.load({ animation: anim([]), active: act('float iFace') });
    var b = st.frame().fins.right.builtins;
    eq(b.iFace, 0, 'face 0 at first');
    eq(b.iFacePrev, 0, 'no face before it');
    eq(b.iFaceTime, 2, 'counts from the start of the suit, a load does not reset it');
    st.setFace(3);
    b = st.frame().fins.right.builtins;
    eq(b.iFace, 3, 'new face');
    eq(b.iFacePrev, 0, 'the one before');
    eq(b.iFaceTime, 0, 'time restarts');
    b = step(st, 0.5).fins.right.builtins;
    eq(b.iFaceTime, 0.5, 'counts');
    st.setFace(3);                             // the same face again changes nothing
    b = step(st, 0.25).fins.right.builtins;
    eq(b.iFaceTime, 0.75, 'same face, time goes on');
    eq(b.iFacePrev, 0, 'same face, previous stays');
    st.setFace(10);
    b = st.frame().fins.right.builtins;
    same([b.iFace, b.iFacePrev, b.iFaceTime], [10, 3, 0], 'face 10 after face 3');

    same(b.iSensors, [-1, -1, -1, -1], 'sensors not known yet');
    same(b.iSystem, [-1, -1, -1, -1], 'system not known yet');
    st.setSensors([36.5, 40, 55, 3200]);       // temperature, humidity, fan %, fan rpm
    st.setSystem([12.5, 48, 30, 0]);           // cpu %, temperature, memory %, fan %
    b = st.frame().fins.right.builtins;
    same(b.iSensors, [36.5, 40, 55, 3200], 'sensors');
    same(b.iSystem, [12.5, 48, 30, 0], 'system');
    st.setSensors([36.5]);                     // what is missing is -1
    same(st.frame().fins.right.builtins.iSensors, [36.5, -1, -1, -1], 'missing readings are -1');
    st.setSensors(null);
    st.setSystem(null);
    b = st.frame().fins.right.builtins;
    same(b.iSensors, [-1, -1, -1, -1], 'null is "not known"');
    same(b.iSystem, [-1, -1, -1, -1], 'null is "not known"');
});

group('iDate: months 1 to 12, seconds rounded to 32 bit', function () {
    var st = make();
    st.load({ animation: anim([]), active: act('vec4 iDate') });
    function date(dt) { return step(st, dt).fins.right.builtins.iDate; }

    // 23:59:58.123 is 23 * 3600 + 59 * 60 + 58.123 = 86398.123 s after midnight.
    // A 32 bit float near 86398 moves in steps of 1/128: 86398.123 * 128 = 11058959.744,
    // the nearest whole number is 11058960, and 11058960 / 128 = 86398.125.
    st.setDate(new Date(2026, 11, 31, 23, 59, 58, 123));
    same(date(0), [2026, 12, 31, 86398.125], 'December is month 12');
    same(date(10), [2026, 12, 31, 86398.125], 'a date that was set stays put');

    // extra: with run it starts there and moves on with the clock
    st.setDate(new Date(2027, 0, 1, 0, 0, 0, 0), { run: true });
    same(date(0), [2027, 1, 1, 0], 'January is month 1, midnight is 0');
    same(date(1.5), [2027, 1, 1, 1.5], 'runs with the clock');
    st.clock.pause();
    same(date(5), [2027, 1, 1, 1.5], 'and stops with it');
    st.clock.resume();

    // null follows the clock. 12:30:15 is 12 * 3600 + 30 * 60 + 15 = 45015.
    st = make({ epoch: new Date(2026, 5, 15, 12, 30, 15).getTime() / 1000 });
    st.load({ animation: anim([]), active: act('vec4 iDate') });
    same(date(0), [2026, 6, 15, 45015], 'the date of the clock');
    same(date(0.5), [2026, 6, 15, 45015.5], 'half a second later');
    st.setDate(new Date(2030, 2, 4, 5, 6, 7));
    same(date(0), [2030, 3, 4, 5 * 3600 + 6 * 60 + 7], 'set');
    st.setDate(null);
    same(date(0), [2026, 6, 15, 45015.5], 'null goes back to the clock');
    st.setDate(new Date(NaN));
    same(date(0), [2026, 6, 15, 45015.5], 'a broken date follows the clock');
});

group('suit sliders: config defaults, per fin values, live changes', function () {
    var a = anim([
        num('speed', 0.5),
        colour('tint', [0.1, 0.2, 0.3]),
        perFin('side', { type: 'float', value: -1 }, { type: 'float', value: 1 }),
        num('spare', 9)                        // the shader does not read this one
    ]);
    var st = make();
    st.load({ animation: a, active: act('float speed', 'vec3 tint', 'float side', 'float iTime') });
    var f = st.frame();
    same(f.mirror, { on: false, flip: false, reason: 'values', setting: 'side' }, 'side differs, so both fins are drawn');
    eq(f.fins.left.draw, true, 'left drawn');
    eq(f.fins.right.draw, true, 'right drawn');
    same(f.fins.left.values, { speed: 0.5, tint: [0.1, 0.2, 0.3], side: -1 }, 'left values');
    same(f.fins.right.values, { speed: 0.5, tint: [0.1, 0.2, 0.3], side: 1 }, 'right values');

    st.setValue('speed', 2, 'left');
    f = st.frame();
    eq(f.fins.left.values.speed, 2, 'left only');
    eq(f.fins.right.values.speed, 0.5, 'right untouched');
    st.setValue('speed', 3, 'both');
    st.setValue('tint', [1, 0, 0]);            // no fin means both
    f = st.frame();
    eq(f.fins.left.values.speed, 3, 'both: left');
    eq(f.fins.right.values.speed, 3, 'both: right');
    same(f.fins.right.values.tint, [1, 0, 0], 'a colour');
    eq(st.getValue('speed', 'left'), 3, 'getValue');
    same(st.getValue('side', 'left'), -1, 'getValue left');
    same(st.getValue('side', 'right'), 1, 'getValue right');
    eq(st.setValue('speed', 'fast'), false, 'a value that is no number is refused');
    eq(st.setValue('speed', 1, 'middle'), false, 'so is a fin that does not exist');
    eq(st.frame().fins.right.values.speed, 3, 'and nothing changed');

    // the list handed in is copied, and so is what frame() hands out
    var mine = [0.5, 0.5, 0.5];
    st.setValue('tint', mine);
    mine[0] = 99;
    f = st.frame();
    same(f.fins.right.values.tint, [0.5, 0.5, 0.5], 'the table keeps its own copy');
    f.fins.right.values.tint[0] = 99;
    f.fins.right.builtins.iSensors[0] = 99;
    f = st.frame();
    same(f.fins.right.values.tint, [0.5, 0.5, 0.5], 'writing into a frame changes nothing');
    same(f.fins.right.builtins.iSensors, [-1, -1, -1, -1], 'not in the built-ins either');

    // back to the config values, at once
    st.resetValues();
    f = st.frame();
    same(f.fins.left.values, { speed: 0.5, tint: [0.1, 0.2, 0.3], side: -1 }, 'reset left');
    same(f.fins.right.values, { speed: 0.5, tint: [0.1, 0.2, 0.3], side: 1 }, 'reset right');

    // a load starts from a clean table
    st.setValue('speed', 7);
    st.setValue('stray', 1);
    st.load({ animation: a, active: act('float speed', 'float stray') });
    same(st.frame().fins.right.values, { speed: 0.5 }, 'clean table after a load');
});

group('live values are taken the way the engine takes them', function () {
    var st = make();
    st.load({
        animation: anim([num('speed', 0.5), { name: 'steps', perFin: false, type: 'int', value: 4 }, colour('tint', [1, 0, 0])]),
        active: act('float speed', 'int steps', 'vec3 tint')
    });
    st.setValue('steps', 2.7);                 // the engine makes int(2.7) of it
    eq(st.frame().fins.right.values.steps, 2, 'an int setting drops what is behind the dot');
    st.setValue('steps', -2.7);
    eq(st.frame().fins.right.values.steps, -2, 'toward 0, not down');
    eq(st.setValue('steps', [1, 2]), false, 'a list is no int');
    eq(st.setValue('steps', Infinity), false, 'neither is infinity');
    eq(st.setValue('speed', [1, 2, 3]), false, 'and a list is no float');
    same(st.frame().fins.right.values, { speed: 0.5, steps: -2, tint: [1, 0, 0] }, 'a refused value changes nothing');

    // a colour setting keeps what it is given, but a lone number does not fit a vec3
    eq(st.setValue('tint', 0.5), true, 'kept');
    var f = st.frame();
    same(f.fins.right.values, { speed: 0.5, steps: -2 }, 'and not sent');
    same(st.inspect().misfits, ['tint'], 'inspect says which');
    eq(st.getValue('tint', 'right'), 0.5, 'it is in the table all the same');
});

group('glide between values: 0.75 s ease, per number, whole numbers stay whole', function () {
    var a = anim([
        num('speed', 1),
        colour('tint', [0, 0, 0]),
        { name: 'steps', perFin: false, type: 'int', value: 0, min: 0, max: 9, step: 1 }
    ]);
    var active = act('float speed', 'vec3 tint', 'int steps');
    var st = make({ glideSeconds: 0.75 });
    st.load({ animation: a, active: active });
    st.setValue('speed', 3);
    st.setValue('tint', [1, 0.5, 0.25]);
    st.setValue('steps', 5);
    st.resetValues({ glide: true });
    var v = st.frame().fins.right.values;
    same(v, { speed: 3, tint: [1, 0.5, 0.25], steps: 5 }, 'the glide starts from the live values');

    // 0.1875 s: a = 0.1875 / 0.75 = 0.25, ease = 0.0625 * 2.5 = 0.15625
    v = step(st, 0.1875).fins.right.values;
    eq(v.speed, 2.6875, '3 + (1 - 3) * 0.15625');
    same(v.tint, [0.84375, 0.421875, 0.2109375], 'each colour part on its own: 1, 0.5 and 0.25 times (1 - 0.15625)');
    eq(v.steps, 4, '5 + (0 - 5) * 0.15625 = 4.21875, a whole number setting rounds to 4');

    // 0.375 s: a = 0.5, ease = 0.5
    v = step(st, 0.1875).fins.right.values;
    eq(v.speed, 2, 'half way');
    same(v.tint, [0.5, 0.25, 0.125], 'half way');
    eq(v.steps, 2, '2.5 rounds to the even neighbour, 2');

    // 0.75 s: done
    v = step(st, 0.375).fins.right.values;
    same(v, { speed: 1, tint: [0, 0, 0], steps: 0 }, 'arrived');
    st.setValue('speed', 9);
    eq(step(st, 0.25).fins.right.values.speed, 9, 'the glide is over, a new value is instant');

    // a value set during the glide becomes the new target
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: a, active: active });
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    st.clock.tick(0.375);
    st.setValue('speed', 5);
    eq(st.frame().fins.right.values.speed, 4, 'from 3 toward 5 at half way: 3 + (5 - 3) * 0.5');

    // a second glide starts from where the first one is
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: a, active: active });
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    st.clock.tick(0.375);                      // speed shows 2 now
    st.resetValues({ glide: true });
    eq(st.frame().fins.right.values.speed, 2, 'no jump');
    eq(step(st, 0.375).fins.right.values.speed, 1.5, '2 + (1 - 2) * 0.5');

    // without glide it is at once, and it stops a glide that runs
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    st.clock.tick(0.1875);
    st.resetValues({ glide: false });
    eq(st.frame().fins.right.values.speed, 1, 'instant');

    // the length of the glide is a setting of the suit
    st = make({ glideSeconds: 2 });
    st.load({ animation: a, active: active });
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    eq(step(st, 1).fins.right.values.speed, 2, 'half way after 1 s of 2');
    st.setGlideSeconds(0);
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    eq(st.frame().fins.right.values.speed, 1, 'a glide of 0 s is instant');
});

group('rainbow: hue from the epoch, a third of a turn per vec3, a float goes to its max', function () {
    var a = anim([
        colour('a', [0, 0.5, 1], { rainbow: true }),                   // 1st rainbow colour: phase 0
        num('amount', 0.25, { max: 2, rainbow: true }),                // a float takes no place in the count
        colour('b', [0, 0, 0], { rainbow: true }),                     // 2nd: phase 1/3
        colour('c', [0, 0, 0], { rainbow: true }),                     // 3rd: phase 2/3
        colour('d', [0, 0, 0], { rainbow: true }),                     // 4th: phase 0 again
        colour('plain', [0.2, 0.2, 0.2]),
        { name: 'nomax', perFin: false, type: 'float', value: 0.25, rainbow: true },
        { name: 'pair', perFin: false, type: 'vec2', value: [1, 2], rainbow: true }
    ]);
    var st = make({ epoch: 1000 });
    st.load({
        animation: a,
        active: act('vec3 a', 'float amount', 'vec3 b', 'vec3 c', 'vec3 d', 'vec3 plain', 'float nomax', 'vec2 pair')
    });
    var v = step(st, 0).fins.right.values;
    same(v.a, [0, 0.5, 1], 'not booped: the stored colour');
    eq(v.amount, 0.25, 'not booped: the stored number');

    st.press();
    // 0.25 s later the blend is 0.5. Hue = fraction of (1000.25 * 0.3) = fraction of 300.075 = 0.075.
    // 0.075 * 6 = 0.45, first sixth of the wheel: (1, 0.45, 0).
    v = step(st, 0.25).fins.right.values;
    nearList(v.a, [0.5, 0.475, 0.5], 'half way from (0, 0.5, 1) to (1, 0.45, 0)');
    eq(v.amount, 1.125, '0.25 + (2 - 0.25) * 0.5');

    // 0.5 s: blend 1. Hue = fraction of (1000.5 * 0.3) = fraction of 300.15 = 0.15, times 6 = 0.9.
    v = step(st, 0.25).fins.right.values;
    nearList(v.a, [1, 0.9, 0], 'phase 0: hue 0.15');
    nearList(v.b, [0, 1, 0.9], 'phase 1/3: hue 0.48333, times 6 = 2.9, third sixth: (0, 1, 0.9)');
    nearList(v.c, [0.9, 0, 1], 'phase 2/3: hue 0.81667, times 6 = 4.9, fifth sixth: (0.9, 0, 1)');
    nearList(v.d, [1, 0.9, 0], 'the 4th colour is back at phase 0');
    eq(v.amount, 2, 'the float is at its max');
    same(v.plain, [0.2, 0.2, 0.2], 'no flag, no change');
    eq(v.nomax, 0.25, 'a float with no max stays');
    same(v.pair, [1, 2], 'other types stay');

    // the hue hangs on the epoch, not on iTime: a restart changes nothing
    st.restart();
    nearList(st.frame().fins.right.values.a, [1, 0.9, 0], 'same colour after a restart');
    // 1/3 s later the hue has moved by 0.1: 0.25, times 6 = 1.5, second sixth: (0.5, 1, 0)
    st.clock.tick(1 / 3);
    nearList(st.frame().fins.right.values.a, [0.5, 1, 0], 'one turn every 3.33 s');

    // per fin: one place in the count for the name, the flag from each fin's own entry
    st = make({ epoch: 1000 });
    st.load({
        animation: anim([
            perFin('x', { type: 'vec3', value: [0, 0, 0], rainbow: true }, { type: 'vec3', value: [0, 0, 0] }),
            colour('y', [0, 0, 0], { rainbow: true })
        ]),
        active: act('vec3 x', 'vec3 y')
    });
    st.press();
    var f = step(st, 0.5);
    same(f.mirror, { on: false, flip: false, reason: 'flags', setting: 'x' }, 'the flag differs between the fins');
    nearList(f.fins.left.values.x, [1, 0.9, 0], 'left x: phase 0');
    same(f.fins.right.values.x, [0, 0, 0], 'right x has no flag');
    nearList(f.fins.left.values.y, [0, 1, 0.9], 'y is the 2nd rainbow colour: phase 1/3');
});

group('suit colour: 0.5 s ease, hue only, accent 1/12 further, hue closes in the short way', function () {
    var a = anim([
        colour('main', [1, 1, 1], { externalColor: true }),
        colour('accent', [1, 1, 1], { externalColorAnalogous: true }),
        colour('both', [0, 0, 0], { externalColor: true, externalColorAnalogous: true }),
        num('level', 0.5, { externalColor: true }),
        colour('free', [0.3, 0.3, 0.3])
    ]);
    var active = act('vec3 main', 'vec3 accent', 'vec3 both', 'float level', 'vec3 free');
    var st = make();
    st.load({ animation: a, active: active });
    function vals(dt) { return step(st, dt).fins.right.values; }

    st.setExternalColor({ on: true, rgb: [0, 1, 0] });     // green: hue 1/3
    same(vals(0).main, [1, 1, 1], 'blend 0 at the instant it is switched on');
    var v = vals(0.25);                                    // blend 0.5
    nearList(v.main, [0.5, 1, 0.5], 'half way from white to green');
    // accent: hue 1/3 + 1/12 = 5/12, times 6 = 2.5, third sixth: (0, 1, 0.5)
    nearList(v.accent, [0.5, 1, 0.75], 'half way from white to (0, 1, 0.5)');
    nearList(v.both, [0, 0.5, 0.25], 'with both flags the accent wins');
    eq(v.level, 0.5, 'the flag does nothing on a float');
    same(v.free, [0.3, 0.3, 0.3], 'no flag, no change');
    v = vals(0.25);                                        // blend 1
    nearList(v.main, [0, 1, 0], 'all green');
    nearList(v.accent, [0, 1, 0.5], 'all accent');

    // switched off it eases back, from where it is
    st.setExternalColor({ on: false });
    nearList(vals(0.25).main, [0.5, 1, 0.5], 'half way back');
    st.setExternalColor({ on: true });                     // back on in the middle: from 0.5 up
    nearList(vals(0.25).main, [0.25, 1, 0.25], 'blend 0.5 + (1 - 0.5) * 0.5 = 0.75');
    st.setExternalColor({ on: false });                    // from 0.75 down
    nearList(vals(0.25).main, [0.625, 1, 0.625], 'blend 0.75 + (0 - 0.75) * 0.5 = 0.375');
    same(vals(0.25).main, [1, 1, 1], 'off');

    // only the hue of the reading counts: a dark dull red gives pure red, a grey has hue 0
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: [0.2, 0.1, 0.1] });
    nearList(vals(0.5).main, [1, 0, 0], 'dark red reads as pure red');
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: [0.5, 0.5, 0.5] });
    nearList(vals(0.5).main, [1, 0, 0], 'a grey has hue 0');

    // no reading yet: nothing happens, even switched on
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: null });
    same(vals(0.5).main, [1, 1, 1], 'no reading, no override');
    st.setExternalColor({ rgb: [0, 0, 1] });               // the first reading is taken as it is
    nearList(vals(0.25).main, [0, 0, 1], 'first reading: blue at once');

    // On the suit a reading never goes away. Taking it away while switching off
    // (what a "follow the suit colour" box does) still lets the colours ease back.
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: [0, 1, 0] });
    nearList(vals(0.5).main, [0, 1, 0], 'green');
    st.setExternalColor({ on: false, rgb: null });
    nearList(vals(0.25).main, [0.5, 1, 0.5], 'half way back, still by way of green');
    same(vals(0.25).main, [1, 1, 1], 'back');
    st.setExternalColor({ on: true });                     // the reading is gone by now
    same(vals(0.5).main, [1, 1, 1], 'switched on with no reading: nothing');
    st.setExternalColor({ on: true, rgb: [0, 1, 0] });
    nearList(vals(0).main, [0, 1, 0], 'a reading arrives while it is on: green at once');
    st.setExternalColor({ rgb: null });                    // taken away while it is on
    same(vals(0).main, [1, 1, 1], 'gone at once');

    // a new reading: the hue closes in with t = 1 - exp(-dt / 0.3)
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: [1, 0, 0] });     // hue 0
    nearList(vals(0.5).main, [1, 0, 0], 'red');
    st.setExternalColor({ rgb: [0.5, 1, 0] });             // hue 0.25
    // 0.3 s later: t = 1 - exp(-1) = 0.632121, hue = 0.25 * 0.632121 = 0.158030,
    // times 6 = 0.948181, first sixth: (1, 0.948181, 0)
    nearList(vals(0.3).main, [1, 0.948181, 0], 'one time constant', 1e-6);
    // 0.3 s more: hue = 0.25 * (1 - exp(-2)) = 0.216166, times 6 = 1.296997,
    // second sixth: (1 - 0.296997, 1, 0) = (0.703003, 1, 0)
    nearList(vals(0.3).main, [0.703003, 1, 0], 'two time constants', 1e-6);
    // accent rides 1/12 ahead of the eased hue: 0.216166 + 0.083333 = 0.299499,
    // times 6 = 1.796997, second sixth: (1 - 0.796997, 1, 0) = (0.203003, 1, 0)
    nearList(vals(0).accent, [0.203003, 1, 0], 'accent follows the eased hue', 1e-6);

    // the short way round: from hue 0.9 to hue 0.1 it goes up through 1, not down through 0.5
    st = make();
    st.load({ animation: a, active: active });
    st.setExternalColor({ on: true, rgb: [1, 0, 0.6] });   // hue 0.9
    nearList(vals(0.5).main, [1, 0, 0.6], 'pink');
    st.setExternalColor({ rgb: [1, 0.6, 0] });             // hue 0.1, which is 0.2 further up
    // hue = 0.9 + 0.2 * 0.632121 = 1.026424, wraps to 0.026424, times 6 = 0.158545: (1, 0.158545, 0)
    nearList(vals(0.3).main, [1, 0.158545, 0], 'through red', 1e-6);
});

group('override order: stored value, rainbow, suit colour, then the song tempo', function () {
    // epoch 999.75, sampled 0.25 s later: 1000 * 0.3 = 300, hue 0, the rainbow colour is pure red
    var st = make({ epoch: 999.75, glideSeconds: 0.5 });
    st.load({
        animation: anim([
            colour('c', [0, 0, 0], { rainbow: true, externalColor: true }),
            colour('m', [1, 1, 1], { externalColor: true }),
            num('bpm', 120, { max: 220, rainbow: true })
        ]),
        active: act('vec3 c', 'vec3 m', 'float bpm', 'float bpmPhase')
    });
    st.setValue('c', [1, 1, 1]);
    st.setValue('bpm', 100);
    st.press();
    st.setExternalColor({ on: true, rgb: [0, 0, 1] });     // blue
    st.resetValues({ glide: true });
    // 0.25 s later the glide (0.5 s long), the boop and the suit colour are all at 0.5
    var v = step(st, 0.25).fins.right.values;
    // c: glide (1, 1, 1) to (0, 0, 0) at 0.5              -> (0.5, 0.5, 0.5)
    //    rainbow: toward red (1, 0, 0) by 0.5             -> (0.75, 0.25, 0.25)
    //    suit colour: a boop wins, 0.5 * (1 - 0.5) = 0.25
    //    toward blue (0, 0, 1) by 0.25                    -> (0.5625, 0.1875, 0.4375)
    same(v.c, [0.5625, 0.1875, 0.4375], 'c in engine order');
    // m has no rainbow flag, so the boop does not hold the suit colour back: 0.5 toward blue
    same(v.m, [0.5, 0.5, 1], 'm');
    // bpm: glide 100 to 120 at 0.5 -> 110, rainbow float toward its max 220 by 0.5 -> 165
    eq(v.bpm, 165, 'bpm with no song');
    eq(v.bpmPhase, 41.25, 'the sum runs on the shown value: 165 * 0.25 s');

    // the song comes last and takes bpm over, whatever the boop says
    st.setMusicClock({ beat: 8, bpm: 90 });
    v = st.frame().fins.right.values;
    eq(v.bpm, 90, 'the song tempo wins');
    eq(v.bpmPhase, 480, 'and bpmPhase is the place in the song: 8 beats * 60');
    same(v.c, [0.5625, 0.1875, 0.4375], 'c is as before');

    // both overrides full: the boop takes all of it from the suit colour
    st = make({ epoch: 999.5 });
    st.load({
        animation: anim([
            colour('c', [1, 1, 1], { rainbow: true, externalColor: true }),
            colour('m', [1, 1, 1], { externalColor: true })
        ]),
        active: act('vec3 c', 'vec3 m')
    });
    st.press();
    st.setExternalColor({ on: true, rgb: [0, 0, 1] });
    v = step(st, 0.5).fins.right.values;       // epoch 1000: red
    same(v.c, [1, 0, 0], 'booped: the rainbow, no blue at all');
    same(v.m, [0, 0, 1], 'not flagged rainbow: all blue');
});

group('sum names: Phase, Cycles, one underscore for a product', function () {
    same(S.parseSumName('speedPhase'), { name: 'speedPhase', kind: 'phase', parts: ['speed'] }, 'speedPhase');
    same(S.parseSumName('bpm_speedPhase'), { name: 'bpm_speedPhase', kind: 'phase', parts: ['bpm', 'speed'] }, 'a product');
    same(S.parseSumName('periodCycles'), { name: 'periodCycles', kind: 'cycles', parts: ['period'] }, 'periodCycles');
    same(S.parseSumName('bpmPhase'), { name: 'bpmPhase', kind: 'phase', parts: ['bpm'] }, 'bpmPhase is a sum like any other');
    eq(S.parseSumName('a_b_cPhase'), null, 'three parts ask for nothing');
    eq(S.parseSumName('_speedPhase'), null, 'an empty part asks for nothing');
    eq(S.parseSumName('speed_Phase'), null, 'an empty part asks for nothing');
    eq(S.parseSumName('a__bPhase'), null, 'two underscores make three parts');
    eq(S.parseSumName('Phase'), null, 'nothing before Phase');
    eq(S.parseSumName('Cycles'), null, 'nothing before Cycles');
    eq(S.parseSumName('speedphase'), null, 'the capital matters');
    eq(S.parseSumName('PhaseShift'), null, 'Phase has to be at the end');
    eq(S.parseSumName('speed'), null, 'a plain name');
    eq(S.parseSumName(7), null, 'not a name');
    // Cycles takes everything before it, underscores included
    same(S.parseSumName('my_periodCycles'), { name: 'my_periodCycles', kind: 'cycles', parts: ['my_period'] }, 'Cycles does not split');
    same(S.parseSumName('xCyclesPhase'), { name: 'xCyclesPhase', kind: 'phase', parts: ['xCycles'] }, 'the last word decides');

    var req = S.sumRequests(['iTime', 'speedPhase', 'speed', 'bpm_speedPhase', 'a_b_cPhase', 'periodCycles']);
    same(req.outputs.map(function (o) { return o.name; }), ['speedPhase', 'bpm_speedPhase', 'periodCycles'], 'outputs');
    same(req.inputs, ['speed', 'bpm', 'period'], 'inputs, each once');
});

group('sums: constant speed, a speed change, products, cycles, no cap', function () {
    var st = make();
    st.load({ animation: anim([num('speed', 0.5)]), active: act('float iTime', 'float speedPhase') });
    var f = st.frame();
    eq(f.fins.right.values.speedPhase, 0, 'starts at 0');
    // a constant speed gives exactly iTime * speed
    for (var i = 1; i <= 8; i++) {
        f = step(st, 0.25);
        eq(f.fins.right.values.speedPhase, f.fins.right.builtins.iTime * 0.5, 'iTime * 0.5 at frame ' + i);
    }
    eq(f.fins.right.builtins.iTime, 2, '2 s in');
    eq(f.fins.right.values.speedPhase, 1, '2 s * 0.5');
    same(Object.keys(f.fins.right.values), ['speedPhase'], 'speed itself is not read by the shader, so it is not sent');
    same(st.inspect().effective, { speed: 0.5 }, 'but it is known as what the sum is made of');

    // a new speed does not make the sum jump: it carries on from where it is
    st.setValue('speed', 4);
    eq(st.frame().fins.right.values.speedPhase, 1, 'no jump at the change');
    eq(step(st, 0.25).fins.right.values.speedPhase, 2, '1 + 4 * 0.25 (iTime * speed would be 9)');
    st.setValue('speed', -2);
    eq(step(st, 0.5).fins.right.values.speedPhase, 1, 'a negative speed runs it back: 2 - 2 * 0.5');
    st.setValue('speed', 0);
    eq(step(st, 5).fins.right.values.speedPhase, 1, 'speed 0 holds it');

    // the time between two frames is not capped
    st.setValue('speed', 0.5);
    eq(step(st, 100).fins.right.values.speedPhase, 51, 'one frame after 100 s: 1 + 0.5 * 100');
    same(st.inspect().sums.right, { speedPhase: 51 }, 'inspect shows the sums');

    st.restart();
    eq(st.frame().fins.right.values.speedPhase, 0, 'restart puts the sums back to 0');

    // products, cycles, and requests that can not be met
    st = make();
    st.load({
        animation: anim([
            num('turn', 2), num('gain', 0.25), num('period', 0.5), colour('tint', [1, 1, 1])
        ]),
        active: act('float turn_gainPhase', 'float periodCycles', 'float ghostPhase', 'float tintPhase',
            'float turn_ghostPhase', 'float a_b_cPhase')
    });
    var v = step(st, 0.25).fins.right.values;
    eq(v.turn_gainPhase, 0.125, 'turn * gain = 0.5 per second');
    eq(v.periodCycles, 0.5, '1 / 0.5 = 2 cycles per second');
    same(Object.keys(v).sort(), ['periodCycles', 'turn_gainPhase'],
        'a sum of a missing setting, of a colour, or with a name that asks for nothing is never sent');
    st.setValue('period', 0.001);              // abs(period) <= 0.001 stops the count
    eq(step(st, 0.25).fins.right.values.periodCycles, 0.5, 'a period of 0.001 stops it');
    st.setValue('period', 0);
    eq(step(st, 0.25).fins.right.values.periodCycles, 0.5, 'so does 0');
    st.setValue('period', 0.002);              // 500 cycles per second
    eq(step(st, 0.25).fins.right.values.periodCycles, 125.5, '0.5 + 500 * 0.25');
    st.setValue('period', -0.5);               // -2 cycles per second
    eq(step(st, 0.25).fins.right.values.periodCycles, 125, '125.5 - 2 * 0.25');
    // a setting that turns up later is added up from the start of the animation
    st.setValue('ghost', 2);
    v = st.frame().fins.right.values;
    eq(v.ghostPhase, 2.5, '2 * 1.25 s');
    eq(v.turn_ghostPhase, 5, '2 * 2 * 1.25 s');

    // the sums run on what is shown: a rainbow float is at its max while booped
    st = make();
    st.load({ animation: anim([num('speed', 1, { max: 3, rainbow: true })]), active: act('float speedPhase') });
    st.frame();
    st.press();
    eq(step(st, 0.5).fins.right.values.speedPhase, 1.5, 'booped: speed shows 3, 3 * 0.5 s');
    // and on a value that glides: 3 down to 1, read 2 at half way
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: anim([num('speed', 1)]), active: act('float speedPhase') });
    st.setValue('speed', 3);
    st.frame();
    st.resetValues({ glide: true });
    eq(step(st, 0.375).fins.right.values.speedPhase, 0.75, 'gliding: speed shows 2, 2 * 0.375 s');
});

group('music clock: the song tempo, the place in the song, small drifts glide, 6 s without news', function () {
    var st = make();
    st.load({
        animation: anim([num('bpm', 120), num('speed', 2)]),
        active: act('float bpm', 'float bpmPhase', 'float bpm_speedPhase')
    });
    function vals(dt) { return step(st, dt).fins.right.values; }
    vals(0.5);
    var v = vals(0.5);
    same(v, { bpm: 120, bpmPhase: 120, bpm_speedPhase: 240 }, 'free: 1 s at 120 bpm is 2 beats, 60 per beat');
    eq(st.inspect().beats, 2, 'beats = bpmPhase / 60');

    st.setMusicClock({ beat: 400, bpm: 90 });
    v = vals(0);
    eq(v.bpm, 90, 'bpm is the song tempo');
    eq(v.bpmPhase, 24000, 'bpmPhase is the place in the song: 400 * 60');
    eq(v.bpm_speedPhase, 240, 'a product is not put on the song, it keeps its own sum');
    v = vals(0.5);
    eq(v.bpmPhase, 24045, '0.5 s at 90 bpm is 0.75 beat: 400.75 * 60');
    eq(v.bpm_speedPhase, 330, 'the product runs on at the song tempo: 240 + 90 * 2 * 0.5');
    eq(st.inspect().beats, 400.75, 'inspect shows the place in the song');
    same(st.inspect().effective, { bpm: 90, speed: 2 }, 'and the tempo the sums run on');

    // a small drift (less than a quarter beat) melts away over 0.5 s
    st.setMusicClock({ beat: 400.85, bpm: 90 });           // the old clock says 400.75: drift -0.1
    near(vals(0).bpmPhase, 24045, 'no jump: (400.85 - 0.1) * 60', 1e-6);
    near(vals(0.25).bpmPhase, 24070.5, 'half melted: (400.85 + 0.375 - 0.05) * 60', 1e-6);
    near(vals(0.25).bpmPhase, 24096, 'gone: (400.85 + 0.75) * 60', 1e-6);
    // a big drift is a seek and jumps at once
    st.setMusicClock({ beat: 500, bpm: 90 });
    eq(vals(0).bpmPhase, 30000, 'seek: 500 * 60');
    st.setMusicClock({ beat: 500.25, bpm: 90 });           // exactly a quarter beat is not "less than"
    eq(vals(0).bpmPhase, 30015, 'a quarter beat jumps: 500.25 * 60');

    // a tempo of 0 or less is ignored, and so is a message with a number missing
    st.setMusicClock({ beat: 1, bpm: 0 });
    st.setMusicClock({ beat: 1, bpm: -90 });
    st.setMusicClock({ beat: 1 });
    st.setMusicClock({ beat: null, bpm: 90 });
    st.setMusicClock({ bpm: 90 });
    st.setMusicClock({ beat: 1, bpm: NaN });
    eq(vals(0).bpmPhase, 30015, 'nonsense is ignored');
    eq(vals(0).bpm, 90, 'and the song plays on');

    // 6 s without news is still live, more is not
    v = vals(6);
    eq(v.bpm, 90, 'still the song after 6 s');
    eq(v.bpmPhase, 30555, '6 s at 90 bpm is 9 beats: 509.25 * 60');
    v = vals(0.5);
    eq(v.bpm, 120, 'after more than 6 s the animation runs free again');
    eq(v.bpmPhase, 30615, 'from where the song left it: 30555 + 120 * 0.5');
    eq(st.inspect().beats, 510.25, '30615 / 60');

    // null switches it off at once
    st.setMusicClock({ beat: 0, bpm: 90 });
    eq(vals(0).bpm, 90, 'on');
    st.setMusicClock(null);
    eq(vals(0).bpm, 120, 'off');
    eq(vals(0.5).bpmPhase, 60, 'free from the last place: 0 + 120 * 0.5');

    // bpm does not have to be read by the shader, being what bpmPhase is made of is enough
    st = make();
    st.load({ animation: anim([num('bpm', 120)]), active: act('float bpmPhase') });
    st.setMusicClock({ beat: 10, bpm: 60 });
    same(step(st, 1).fins.right.values, { bpmPhase: 660 }, '11 beats * 60, and no bpm to send');

    // an animation with no bpm setting does not follow the song
    st = make();
    st.load({ animation: anim([num('speed', 1)]), active: act('float bpmPhase', 'float bpm', 'float speed') });
    st.setMusicClock({ beat: 10, bpm: 60 });
    same(step(st, 1).fins.right.values, { speed: 1 }, 'no bpm setting: bpm and bpmPhase are left alone');
    eq(st.inspect().beats, 11, 'the song is still there to look at');
});

group('mirror mode: when the left fin is a copy, and why', function () {
    var a = anim([num('speed', 0.5), colour('tint', [1, 0, 0], { rainbow: true })]);
    var st = make();
    st.load({ animation: a, active: act('float speed', 'vec3 tint') });
    var f = st.frame();
    same(f.mirror, { on: true, flip: false, reason: 'same' }, 'same on both fins');
    same(f.fins.left, { draw: false, builtins: {}, values: {} }, 'the left fin is a copy');
    eq(f.fins.right.draw, true, 'the right fin is drawn');

    st.setValue('speed', 1, 'left');
    f = st.frame();
    same(f.mirror, { on: false, flip: false, reason: 'values', setting: 'speed' }, 'a value differs');
    eq(f.fins.left.draw, true, 'both drawn');
    eq(global.SM.t('suitState.mirror.' + f.mirror.reason, f.mirror).indexOf('The suit slider speed is not the same'), 0,
        'the reason word finds its sentence, with the name of the slider');
    st.setValue('speed', 1, 'right');
    same(st.frame().mirror, { on: true, flip: false, reason: 'same' }, 'equal again');
    st.setValue('stray', 1, 'right');
    same(st.frame().mirror, { on: false, flip: false, reason: 'values', setting: 'stray' }, 'a value only one fin has');
    st.setValue('stray', 1, 'left');
    same(st.frame().mirror.reason, 'same', 'now both have it');
    st.setValue('tint', [1, 0, 0.5], 'left');
    same(st.frame().mirror, { on: false, flip: false, reason: 'values', setting: 'tint' }, 'a colour differs');
    st.setValue('tint', [1, 0, 0.5], 'right');

    st.setMirrorMode('off');
    f = st.frame();
    same(f.mirror, { on: false, flip: false, reason: 'off' }, 'switched off');
    eq(f.fins.left.draw, true, 'both drawn');
    st.setMirrorMode('auto');
    eq(st.frame().mirror.on, true, 'back on');
    eq(make({ mirrorMode: 'off' }).frame().mirror.reason, 'off', 'off from the start');
    eq(make({ mirrorMode: 'OFF' }).frame().mirror.reason, 'off', 'in any case');
    // the engine only knows the word. A YAML false (an unquoted off) leaves mirror mode on.
    eq(make({ mirrorMode: false }).frame().mirror.reason, 'empty', 'false is not the word off');

    // fins that glide from different values are drawn apart until the glide is over
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: a, active: act('float speed') });
    st.setValue('speed', 2, 'left');
    st.resetValues({ glide: true });
    f = st.frame();
    same(f.mirror, { on: false, flip: false, reason: 'glide', setting: 'speed' }, 'gliding from 2 and from 0.5');
    eq(step(st, 0.375).fins.left.values.speed, 1.25, 'left: 2 + (0.5 - 2) * 0.5');
    eq(st.frame().fins.right.values.speed, 0.5, 'right: 0.5 to 0.5');
    step(st, 0.375);                           // the glide ends in this frame
    same(step(st, 0.25).mirror, { on: true, flip: false, reason: 'same' }, 'one picture again');

    // mirrorX is the one setting that may differ
    var mx = anim([
        num('speed', 0.5),
        perFin('mirrorX', { type: 'float', value: 1 }, { type: 'float', value: -1 })
    ]);
    st = make();
    st.load({ animation: mx, active: act('float speed', 'float mirrorX') });
    f = st.frame();
    same(f.mirror, { on: true, flip: true, reason: 'mirrorX' }, 'the shader reads mirrorX: a flipped copy');
    eq(f.fins.left.draw, false, 'left is a copy');
    eq(f.fins.right.values.mirrorX, -1, 'the right fin is the one drawn, with its own mirrorX');
    st.load({ animation: mx, active: act('float speed') });
    same(st.frame().mirror, { on: true, flip: false, reason: 'mirrorXUnused' }, 'the shader ignores mirrorX: a plain copy');
    st.load({ animation: mx, active: act('float speed', 'float mirrorX') });
    st.setValue('mirrorX', -1, 'left');
    same(st.frame().mirror, { on: true, flip: false, reason: 'same' }, 'mirrorX equal: a plain copy');
    st.setValue('mirrorX', 1, 'left');
    st.setValue('speed', 3, 'left');
    same(st.frame().mirror, { on: false, flip: false, reason: 'values', setting: 'speed' }, 'mirrorX and something else differ');

    // the colour flags count too
    st = make();
    st.load({
        animation: anim([perFin('tint',
            { type: 'vec3', value: [1, 1, 1], externalColor: true },
            { type: 'vec3', value: [1, 1, 1], externalColorAnalogous: true })]),
        active: act('vec3 tint')
    });
    same(st.frame().mirror, { on: false, flip: false, reason: 'flags', setting: 'tint' }, 'main colour on one fin, accent on the other');
});

group('mirror mode: the left fin still counts its frames, its sums wait', function () {
    var st = make();
    st.load({
        animation: anim([num('speed', 0.5), num('side', 0)]),
        active: act('float speedPhase', 'float side', 'int frame')
    });
    var f, i;
    for (i = 0; i < 8; i++) { f = step(st, 0.25); }        // frames 0 to 7, 2 s
    eq(f.mirror.reason, 'same', 'mirrored');
    eq(f.fins.right.builtins.frame, 7, 'frame 7 on the right');
    eq(f.fins.right.values.speedPhase, 1, 'right sum: 0.5 * 2 s');
    same(st.inspect().sums, { left: {}, right: { speedPhase: 1 } }, 'the left fin has not added anything up');
    eq(st.inspect().effectiveLeft, null, 'and shows nothing of its own');

    st.setValue('speed', 2);
    for (i = 0; i < 4; i++) { f = step(st, 0.25); }        // frames 8 to 11, 1 s more
    eq(f.fins.right.values.speedPhase, 3, 'right sum: 1 + 2 * 1 s');

    // now the fins differ and the left one is drawn for the first time: it adds the
    // whole 3 s in one go at today's speed. The right one knows the true story.
    st.setValue('side', -1, 'left');
    f = st.frame();                            // same clock time: frame 11 again
    eq(f.mirror.reason, 'values', 'drawn apart');
    eq(f.fins.left.builtins.frame, 11, 'the left fin counted every frame while it was a copy');
    eq(f.fins.right.builtins.frame, 11, 'same frame as the right');
    eq(f.fins.left.values.speedPhase, 6, 'left: 2 * 3 s in one step');
    eq(f.fins.right.values.speedPhase, 3, 'right: as before');
    f = step(st, 0.25);
    eq(f.fins.left.builtins.frame, 12, 'frame 12');
    eq(f.fins.left.values.speedPhase, 6.5, 'left carries on: 6 + 2 * 0.25');
    eq(f.fins.right.values.speedPhase, 3.5, 'right: 3 + 2 * 0.25');
    same(st.inspect().sums, { left: { speedPhase: 6.5 }, right: { speedPhase: 3.5 } }, 'inspect shows both');
    same(st.inspect().effectiveLeft, { speed: 2, side: -1 }, 'left values');
    same(st.inspect().effective, { speed: 2, side: 0 }, 'right values');

    // a copy again: the left sum waits, the frames go on
    st.setValue('side', 0, 'left');
    f = step(st, 1);
    eq(f.mirror.on, true, 'mirrored again');
    eq(f.fins.right.values.speedPhase, 5.5, 'right: 3.5 + 2 * 1');
    eq(st.inspect().sums.left.speedPhase, 6.5, 'left waits');
    st.setValue('side', 1, 'left');
    f = step(st, 0.25);
    eq(f.fins.left.builtins.frame, 14, 'frames 13 and 14 were counted');
    eq(f.fins.left.values.speedPhase, 9, 'left: 6.5 + 2 * 1.25 s gap');
});

group('relink: time, frame and sums go on, live values stay, new ones take the config', function () {
    var st = make();
    st.load({
        animation: anim([num('speed', 0.5), colour('tint', [1, 0, 0]), num('old', 0.1)]),
        active: act('float iTime', 'int frame', 'float speed', 'float speedPhase', 'vec3 tint', 'float old', 'float oldPhase')
    });
    var f;
    for (var i = 0; i < 8; i++) { f = step(st, 0.25); }    // frames 0 to 7, 2 s
    eq(f.fins.right.values.speedPhase, 1, 'before: 0.5 * 2 s');
    st.setValue('speed', 2);                   // the person moved a slider
    st.setValue('tint', [0, 1, 0]);

    // the code and the config changed: speed has a new default, tint became a number,
    // glow is new, old is gone
    var next = anim([num('speed', 0.7), num('tint', 0.25), num('glow', 0.3)]);
    st.relink({
        animation: next,
        active: act('float iTime', 'int frame', 'float speed', 'float speedPhase', 'float tint', 'float glow', 'float glowPhase')
    });
    f = st.frame();                            // same clock time: the same frame again
    eq(f.fins.right.builtins.iTime, 2, 'iTime goes on');
    eq(f.fins.right.builtins.frame, 7, 'the frame counter goes on');
    eq(f.fins.right.values.speed, 2, 'same setting, same type: the live value stays');
    eq(f.fins.right.values.tint, 0.25, 'the type changed: the config value');
    eq(f.fins.right.values.glow, 0.3, 'a new setting: the config value');
    eq(f.fins.right.values.speedPhase, 1, 'a sum that is still asked for keeps its value');
    eq(f.fins.right.values.glowPhase, 0.6, 'a new sum counts from the start of the animation: 0.3 * 2 s');
    eq('old' in f.fins.right.values, false, 'a setting that is gone is gone');
    eq('oldPhase' in f.fins.right.values, false, 'and so is its sum');
    f = step(st, 0.25);
    eq(f.fins.right.builtins.iTime, 2.25, 'time moves on');
    eq(f.fins.right.builtins.frame, 8, 'next frame');
    eq(f.fins.right.values.speedPhase, 1.5, '1 + 2 * 0.25, no jump');
    near(f.fins.right.values.glowPhase, 0.675, '0.6 + 0.3 * 0.25');

    // from one value for both fins to one per fin is a new setting: the config values
    st.relink({
        animation: anim([perFin('speed', { type: 'float', value: 0.1 }, { type: 'float', value: -0.1 }), num('tint', 0.25)]),
        active: act('float speed', 'float speedPhase', 'float tint')
    });
    f = st.frame();
    eq(f.fins.left.values.speed, 0.1, 'left takes its config value');
    eq(f.fins.right.values.speed, -0.1, 'right takes its config value');
    eq(f.fins.right.values.speedPhase, 1.5, 'the sum goes on all the same');

    // the flags come from the new config: tint becomes a rainbow colour
    st = make({ epoch: 999.5 });
    st.load({ animation: anim([colour('tint', [0, 0, 0])]), active: act('vec3 tint') });
    st.press();
    st.clock.tick(0.5);                        // epoch 1000: the rainbow is at pure red
    same(st.frame().fins.right.values.tint, [0, 0, 0], 'no flag yet');
    st.relink({ animation: anim([colour('tint', [0, 0, 0], { rainbow: true })]), active: act('vec3 tint') });
    same(st.frame().fins.right.values.tint, [1, 0, 0], 'the rainbow flag of the new config');

    // a relink does not start a glide, and one that runs goes on for the settings that stay
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: anim([num('speed', 1)]), active: act('float speed') });
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    st.clock.tick(0.375);
    st.relink({ animation: anim([num('speed', 1), num('glow', 0.3)]), active: act('float speed', 'float glow') });
    same(st.frame().fins.right.values, { speed: 2, glow: 0.3 }, 'half way through the glide, the new setting at once');

    // extra: a forgotten sum counts again from the start
    st = make();
    st.load({ animation: anim([num('speed', 0.5)]), active: act('float speedPhase') });
    step(st, 2);
    st.setValue('speed', 2);
    eq(step(st, 1).fins.right.values.speedPhase, 3, '0.5 * 2 + 2 * 1');
    st.forgetSums(['speedPhase']);
    eq(st.frame().fins.right.values.speedPhase, 6, 'forgotten: 2 * 3 s, as if it always ran at 2');

    // a relink before any load is a load
    st = make();
    st.relink({ animation: anim([num('speed', 0.5)]), active: act('float speed') });
    same(st.frame().fins.right.values, { speed: 0.5 }, 'relink with nothing loaded');
    // an entry with no value is not a setting, whatever was there before
    st.relink({ animation: anim([{ name: 'speed', perFin: false, type: 'float' }]), active: act('float speed') });
    same(st.frame().fins.right.values, {}, 'an entry with no value');
});

group('preview only settings (setExtra)', function () {
    var st = make();
    st.load({
        animation: anim([num('speed', 0.5)]),
        active: act('float smk0Size', 'vec3 smk0Colour', 'bool smk0Glow', 'int smk0Count', 'float smk0TurnSpeedPhase', 'float speed')
    });
    st.setExtra('smk0Size', 0.31);
    st.setExtra('smk0Colour', [1, 0.5, 0]);
    st.setExtra('smk0Glow', true);
    st.setExtra('smk0Count', 6);
    st.setExtra('smk0TurnSpeed', 0.5);
    var f = step(st, 2);
    same(f.mirror, { on: true, flip: false, reason: 'same' }, 'the same on both fins, so still one picture');
    same(f.fins.right.values, {
        speed: 0.5, smk0Size: 0.31, smk0Colour: [1, 0.5, 0], smk0Glow: 1, smk0Count: 6, smk0TurnSpeedPhase: 1
    }, 'sent like any setting, and its sum is fed: 0.5 * 2 s');

    // moving the knob does not make its sum jump
    st.setExtra('smk0TurnSpeed', 2);
    eq(st.frame().fins.right.values.smk0TurnSpeedPhase, 1, 'no jump');
    eq(step(st, 0.25).fins.right.values.smk0TurnSpeedPhase, 1.5, '1 + 2 * 0.25');

    // they are not what the suit gets, so inspect leaves them out unless asked
    same(st.inspect().effective, { speed: 0.5 }, 'inspect: suit sliders only');
    same(st.inspect().sums.right, {}, 'inspect: no preview sums');
    eq(st.inspect({ extras: true }).effective.smk0Size, 0.31, 'inspect with extras');
    eq(st.inspect({ extras: true }).sums.right.smk0TurnSpeedPhase, 1.5, 'inspect with extras, sums');

    // they outlive a relink, a reset and a load
    st.relink({ animation: anim([num('speed', 0.5)]), active: act('float smk0Size', 'float smk0TurnSpeedPhase') });
    f = st.frame();
    eq(f.fins.right.values.smk0Size, 0.31, 'after a relink');
    eq(f.fins.right.values.smk0TurnSpeedPhase, 1.5, 'and the sum too');
    st.resetValues();
    eq(st.frame().fins.right.values.smk0Size, 0.31, 'after a reset');
    st.load({ animation: anim([num('speed', 0.5)]), active: act('float smk0Size') });
    eq(st.frame().fins.right.values.smk0Size, 0.31, 'after a load');

    // they never glide
    st = make({ glideSeconds: 0.75 });
    st.load({ animation: anim([num('speed', 1)]), active: act('float speed', 'float smk0Size') });
    st.setExtra('smk0Size', 0.2);
    st.setValue('speed', 3);
    st.resetValues({ glide: true });
    st.setExtra('smk0Size', 0.4);
    f = step(st, 0.375);
    eq(f.fins.right.values.smk0Size, 0.4, 'the knob is where it was put');
    eq(f.fins.right.values.speed, 2, 'while the suit slider glides');

    // taking them away
    st.setExtra('smk0Size', null);
    eq('smk0Size' in st.frame().fins.right.values, false, 'one removed');
    st.setExtra('smk1Size', 0.1);
    st.clearExtras();
    same(st.inspect({ extras: true }).effective, { speed: 2 }, 'all removed (speed is still half way through its glide)');
});

group('pause moves nothing', function () {
    var st = make({ glideSeconds: 0.75 });
    st.load({
        animation: anim([num('speed', 0.5), num('fade', 1), colour('tint', [0, 0, 0], { rainbow: true })]),
        active: act('float iTime', 'int frame', 'float speedPhase', 'float fade', 'vec3 tint', 'float iBoop')
    });
    step(st, 0.25);
    step(st, 0.25);
    st.press();
    st.setValue('fade', 3);
    st.resetValues({ glide: true });
    var before = step(st, 0.25);               // frame 2, in the middle of a boop and of a glide
    eq(before.fins.right.builtins.frame, 2, 'frame 2');
    eq(before.fins.right.builtins.iBoop, 0.5, 'half booped');
    // 0.25 s into a 0.75 s glide: a = 1/3, ease = 1/9 * (3 - 2/3) = 7/27
    near(before.fins.right.values.fade, 3 + (1 - 3) * 7 / 27, 'a third of the way through the glide');
    eq(before.fins.right.values.speedPhase, 0.375, '0.5 * 0.75 s');
    eq(before.redraw, false, 'the clock moved, so this is a new frame');
    var look = st.inspect();

    // the same frame again, and it says so
    var again = Object.assign({}, before, { redraw: true });
    st.clock.pause();
    for (var i = 0; i < 3; i++) {
        st.clock.tick(1);
        same(st.frame(), again, 'the same frame again, ' + (i + 1));
    }
    same(st.inspect(), look, 'inspect has not moved');
    eq(st.clock.elapsed(), 0.75, 'the clock stands still');

    st.clock.resume();
    var f = step(st, 0.25);
    eq(f.redraw, false, 'a new frame after the pause');
    eq(f.fins.right.builtins.frame, 3, 'frame 3 after the pause');
    eq(f.fins.right.builtins.iTime, 1, 'time moves again');
    eq(f.fins.right.builtins.iBoop, 1, 'the boop went on: 0.5 s after the press');
    eq(f.fins.right.values.speedPhase, 0.5, 'the sum too: 0.5 * 1 s');
    // 0.5 s into the glide: a = 2/3, ease = 4/9 * (3 - 4/3) = 20/27
    near(f.fins.right.values.fade, 3 + (1 - 3) * 20 / 27, 'and the glide');

    // a slider moved during a pause shows at once, and nothing else changes
    st = make();
    st.load({ animation: anim([num('speed', 0.5)]), active: act('float iTime', 'int frame', 'float speed', 'float speedPhase') });
    step(st, 0.25);
    step(st, 0.25);
    step(st, 0.25);                            // frame 2 at 0.75 s
    st.clock.pause();
    st.setValue('speed', 4);
    st.clock.tick(1);
    f = st.frame();
    eq(f.fins.right.builtins.frame, 2, 'still frame 2');
    eq(f.fins.right.builtins.iTime, 0.75, 'still 0.75 s');
    eq(f.fins.right.values.speed, 4, 'the new value shows');
    eq(f.fins.right.values.speedPhase, 0.375, 'the sum has not moved: 0.5 * 0.75');
    st.clock.resume();
    f = step(st, 0.25);
    eq(f.fins.right.builtins.frame, 3, 'frame 3');
    eq(f.fins.right.values.speedPhase, 1.375, 'then it runs at the new speed: 0.375 + 4 * 0.25');

    // a clock at speed 0 is a pause too
    st.clock.setSpeed(0);
    st.clock.tick(1);
    f = st.frame();
    eq(f.fins.right.builtins.frame, 3, 'speed 0: the same frame');
    eq(f.fins.right.values.speedPhase, 1.375, 'speed 0: the same sum');

    // two frames with no tick in between are the same frame as well
    st.clock.setSpeed(1);
    eq(st.frame().fins.right.builtins.frame, 3, 'no tick: the same frame');
    eq(step(st, 0.25).fins.right.builtins.frame, 4, 'a tick: the next one');

    // paused from the very start: frame 0 stays frame 0, then it goes on
    st = make();
    st.clock.pause();
    st.load({ animation: anim([]), active: act('int frame') });
    f = st.frame();
    eq(f.fins.right.builtins.frame, 0, 'first frame');
    eq(f.redraw, false, 'the first frame after a load is never a redraw');
    f = st.frame();
    eq(f.fins.right.builtins.frame, 0, 'again');
    eq(f.redraw, true, 'the second one is');
    st.clock.resume();
    eq(step(st, 0.25).fins.right.builtins.frame, 1, 'then frame 1');
});

group('a value that does not fit the declared type is not sent', function () {
    var st = make();
    st.load({
        animation: anim([
            num('speed', 0.5),                                              // a float into a vec3
            colour('tint', [1, 0, 0]),                                      // a colour into a float
            num('count', 3),                                                // a config float into an int
            { name: 'steps', perFin: false, type: 'int', value: 4 },        // a config int into an int: fine
            { name: 'level', perFin: false, type: 'int', value: 2 },        // a whole number into a float: fine
            num('tex', 1)                                                   // a number into a sampler
        ]),
        active: act('vec3 speed', 'float speedPhase', 'float tint', 'int count', 'int steps', 'float level', 'sampler2D tex')
    });
    var f = step(st, 1);
    same(f.fins.right.values, { steps: 4, level: 2 }, 'only what fits');
    same(st.inspect().misfits, ['speed', 'tint', 'count', 'tex'], 'inspect names the rest');
    same(st.inspect().effective, { steps: 4, level: 2 }, 'and they are not part of what is shown');
    // speedPhase is not sent either: the engine leaves a setting it could not write out of the sums

    eq(S.fits('float', 0.5), true, 'float');
    eq(S.fits('float', [1, 2, 3]), false, 'a list into a float');
    eq(S.fits('vec3', [1, 2, 3]), true, 'vec3');
    eq(S.fits('vec3', [1, 2]), false, 'two numbers into a vec3');
    eq(S.fits('vec3', 1), false, 'one number into a vec3');
    eq(S.fits('int', 3), true, 'int');
    eq(S.fits('int', 2.5), false, 'a fraction into an int');
    eq(S.fits('int', 3, 'float'), false, 'a config float into an int');
    eq(S.fits('bool', 1), true, 'bool');
    eq(S.fits('uint', 3), true, 'uint');
    eq(S.fits('uint', -1), false, 'a negative number into a uint');
    eq(S.fits('ivec2', [1, 2]), true, 'ivec2');
    eq(S.fits('ivec2', [1, 2.5]), false, 'a fraction into an ivec2');
    eq(S.fits('int', 2.5, undefined, true), true, 'loose: only the count matters');
    eq(S.fits('vec3', [1, 2], undefined, true), false, 'loose: the count still matters');
    eq(S.fits('sampler2D', 2), false, 'a sampler is not a setting');
    eq(S.fits('', [1, 2]), true, 'a type that is not known lets everything through');
    eq(S.fits(undefined, 1), true, 'no type at all');
});

group('a setting named like a built-in wins over it', function () {
    var st = make({ mirrorMode: 'off' });
    st.load({
        animation: anim([perFin('iTime', { type: 'float', value: 42 }, { type: 'float', value: 43 })]),
        active: act('float iTime', 'int frame')
    });
    var f = step(st, 1);
    eq(f.fins.left.values.iTime, 42, 'the setting is sent');
    eq('iTime' in f.fins.left.builtins, false, 'and the built-in is not');
    eq(f.fins.right.values.iTime, 43, 'right');
    eq(f.fins.left.builtins.frame, 0, 'the other built-ins are there');
});

group('inspect: what the suit is sending', function () {
    var st = make({ mirrorMode: 'off' });
    st.load({
        animation: anim([num('speed', 0.5), perFin('side', { type: 'float', value: -1 }, { type: 'float', value: 1 }),
            colour('tint', [0, 0, 0], { rainbow: true }), num('spare', 9)]),
        active: act('float speedPhase', 'float side', 'vec3 tint', 'float side_speedPhase')
    });
    st.press();
    step(st, 0.25);
    step(st, 0.25);
    var look = st.inspect();
    eq(look.time, 0.5, 'time is iTime');
    eq(look.frame, 1, 'frame is the number of the last frame');
    eq(look.boop, 1, 'boop');
    eq(look.boopTime, 0.5, 'boopTime');
    same(look.sums, {
        left: { speedPhase: 0.25, side_speedPhase: -0.25 },
        right: { speedPhase: 0.25, side_speedPhase: 0.25 }
    }, 'the sums of each fin');
    eq(look.effective.side, 1, 'effective is the right fin');
    eq(look.effectiveLeft.side, -1, 'effectiveLeft is the left one');
    eq(look.effective.speed, 0.5, 'a setting a sum is made of');
    eq('spare' in look.effective, false, 'a setting nobody reads is not there');
    checks += 1;
    assert.ok(look.effective.tint[0] > 0, 'the colour as it is shown, rainbow and all');
    eq(look.beats, null, 'no beats without bpm or a song');
    same(look.misfits, [], 'everything fits');
    // it hands out copies
    look.sums.right.speedPhase = 99;
    eq(st.inspect().sums.right.speedPhase, 0.25, 'changing what inspect gave changes nothing');
    st = make();
    st.load({ animation: anim([colour('tint', [0.25, 0.5, 1])]), active: act('vec3 tint') });
    step(st, 0.25);
    look = st.inspect();
    look.effective.tint[0] = 99;
    same(st.inspect().effective.tint, [0.25, 0.5, 1], 'a colour is a copy too');
    same(st.frame().fins.right.values.tint, [0.25, 0.5, 1], 'and the table of values is untouched');
});

group('events: the engine reads the event pixel on every other frame', function () {
    var st = make();
    st.load({ animation: anim([]), active: act(), usesEvents: true });
    var reads = [];
    for (var i = 0; i < 6; i++) { reads.push(step(st, 0.25).readEvents); }
    same(reads, [false, true, false, true, false, true], 'every other frame');
    st.setRenderScale(0.75);
    eq(step(st, 0.25).readEvents, false, 'never below render scale 1');
    eq(step(st, 0.25).readEvents, false, 'never below render scale 1');
    st.setRenderScale(1);
    st.relink({ animation: anim([]), active: act(), usesEvents: false });
    eq(step(st, 0.25).readEvents, false, 'not for a shader without events');
    eq(step(st, 0.25).readEvents, false, 'not for a shader without events');
});

group('odd input does no harm', function () {
    var st = make();
    st.load();
    eq(st.frame().fins.right.draw, true, 'a load with nothing is an empty animation');
    st.load({
        animation: {
            uniforms: [
                null, 7, { type: 'float', value: 1 }, { name: '', type: 'float', value: 1 },
                { name: 'novalue', perFin: false, type: 'float' },
                { name: 'text', perFin: false, type: 'float', value: 'abc' },
                { name: 'flag', perFin: false, type: 'float', value: true },
                { name: 'half', perFin: true, left: { type: 'float', value: 0.5 } },
                { name: 'constructor', perFin: false, type: 'float', value: 2 },
                { name: 'toStringPhase', perFin: false, type: 'float', value: 3 }
            ]
        },
        active: {
            left: [{ name: 'novalue', type: 'float' }, { name: 'text', type: 'float' }, { name: 'flag', type: 'float' },
                { name: 'half', type: 'float' }, { name: 'constructor', type: 'float' }, { name: 'constructorPhase', type: 'float' },
                { name: 'toStringPhase', type: 'float' }, null, {}, 'bare', { name: 'half', type: 'float' }],
            right: undefined
        }
    });
    var f = step(st, 1);
    eq(f.mirror.reason, 'values', 'half is only on the left fin');
    same(f.fins.left.values, { flag: 1, half: 0.5, constructor: 2, toStringPhase: 3, constructorPhase: 2 },
        'entries with no name or no number are skipped, true counts as 1, any name is fine');
    same(f.fins.right.values, {}, 'no active uniforms on the right');
    st.setValue('', 1);
    st.setValue(null, 1);
    st.setExtra('', 1);
    st.setExternalColor(null);
    st.setExternalColor({ rgb: [1, 'x', 0] });
    st.setExternalColor({ rgb: [1, 0] });
    st.setMusicClock(7);
    st.setMusicClock({ beat: 'x', bpm: 120 });
    st.setFace('x');
    st.setSensors('abcd');
    st.setDate('yesterday');
    st.resetValues(null);
    st.relink();
    st.restart();
    f = st.frame();
    eq(f.fins.right.draw, true, 'still drawing');
    eq(f.fins.right.builtins.iFace, 0, 'a face that is no number is ignored');
    same(f.fins.right.builtins.iSensors, [-1, -1, -1, -1], 'sensors that are no numbers are unknown');

    // a name that is special to JavaScript is only a name. 1 s at one turn per 5 s is 0.2.
    st = make();
    st.load({
        animation: { uniforms: [{ name: '__proto__', perFin: false, type: 'float', value: 5 }] },
        active: [{ name: '__proto__', type: 'float' }, { name: '__proto__Cycles', type: 'float' }]
    });
    f = step(st, 1);
    var handed = f.fins.right.values;
    eq(Object.getPrototypeOf(handed), Object.prototype, 'the table handed out is still a plain object');
    same(Object.keys(handed), ['__proto__', '__proto__Cycles'], 'the odd name is a key like any other');
    eq(handed['__proto__'], 5, 'with its value');
    eq(handed['__proto__Cycles'], 0.2, 'and its sum');
    same(Object.keys(st.inspect().effective), ['__proto__'], 'inspect shows it too');
    eq(({}).speed, undefined, 'and nothing leaked into every other object');
});

console.log('ok ' + checks + ' checks');
