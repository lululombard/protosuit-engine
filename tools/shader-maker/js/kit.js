// Shader maker, the kit: the small GLSL helpers a tool-made file can use, the
// signals of main() and what a number can follow. Text only, nothing is drawn here.
(function (root) {
    'use strict';

    if (!root.SM && typeof require !== 'undefined') { require('./core.js'); }
    var SM = root.SM = root.SM || {};

    // ---- words. The comments below end up in the .glsl file, above each helper.
    SM.strings.add('en', {
        'kit.AUDIO_TOP_HZ': 'audio_capture.max_freq_hz in config.yaml',

        'kit.rot2D': 'Turns a shape: give it the spot you are drawing and the shape turns by the angle a, counter clockwise.',
        'kit.fill': '1 inside a shape and 0 outside, with a soft edge. d is the distance to the shape, aa how soft the edge is.',
        'kit.outline': 'Makes a shape hollow: the distance to a line of the given width that runs along its border.',
        'kit.glow': 'A soft light around a shape: 1 on the shape, fading the further away you get. size is how far it reaches.',
        'kit.hue': 'A rainbow colour: t = 0 is red, 0.33 green, 0.67 blue and 1 is red again.',

        'kit.around': 'The spot p seen from one of n copies around the middle: 0 is the nearest, 1 the next. +y points outward.',
        'kit.around.angle': 'the angle from straight up',
        'kit.around.fold': 'the same angle in every slice',
        'kit.around.next': 'the next copy is on the side the spot leans to',

        'kit.sdHexagon': 'Distance to the border of a hexagon with a flat side up, negative inside. r goes from its centre to a flat side.',
        'kit.sdHexagon.normal': 'points from the top side to the slanted one next to it',
        'kit.sdHexagon.quarters': 'all four quarters look the same',
        'kit.sdHexagon.fold': 'fold the slanted side onto the top side',
        'kit.sdHexagon.near': 'step to the nearest spot of the top side',

        'kit.sdTriangle': 'Distance to the border of a triangle with its point up, negative inside. r goes from its centre to a flat side.',
        'kit.sdTriangle.normal': 'points from the flat side to a slanted one',
        'kit.sdTriangle.halves': 'left and right look the same',
        'kit.sdTriangle.fold': 'fold the slanted side onto the flat side',
        'kit.sdTriangle.near': 'step to the nearest spot of the flat side',
        'kit.sdBox': 'Distance to the border of a box, negative inside. halfSize is half its width and height, corner rounds the corners.',

        'kit.sdStar': 'Distance to the border of a star with a tip up, negative inside. r reaches a tip, inner (0 to 1) sets the dents.',
        'kit.sdStar.slice': 'half the angle between two tips',
        'kit.sdStar.fold': 'fold onto one half of one point',
        'kit.sdStar.side': 'the side that runs from the tip to the dent',
        'kit.sdStar.near': 'from the nearest spot of that side to p',

        'kit.sdHeart': 'Distance to the border of a heart, negative inside. r is half its height.',
        'kit.sdHeart.unit': 'a square on its tip with two round bumps',
        'kit.sdHeart.bump': 'near a round bump',
        'kit.sdHeart.dip': 'from the dip between the bumps',
        'kit.sdHeart.side': 'from the straight side',

        'kit.sdBar': 'Distance to the border of a bar that lies flat, with round ends, negative inside. len is half its length.',
        'kit.sdBar.near': 'step to the nearest spot of its middle line',

        'kit.sdArc': 'Distance to an arc, a part of a circle line, negative inside. part (0 to 1) says how much of the circle is drawn.',
        'kit.sdArc.half': 'half the opening, the arc is centred straight up',
        'kit.sdArc.end': 'where the arc ends',

        'kit.hash21': 'A random number from 0 to 1 that is always the same for the same p. No sin in it, so the suit and the PC agree.',
        'kit.noise21': 'Soft random clouds from 0 to 1: like hash21, but it changes gently from one whole number to the next.',
        'kit.noise21.ease': 'ease between the four corners',

        'kit.loud': 'How loud the sound is between two pitches in Hz, from 0 to 1. It reads the spectrum row of iChannel0.',
        'kit.loud.place': 'where the two pitches sit on the row, 0 to 1',

        'kit.beatPulse': '1 right on every beat, then it fades until the next one. beats is the number that goes up by 1 per beat.',

        'kit.hexCell': 'A honeycomb of cells 1 wide: xy is the middle of the cell p is in, z how far p is from the border of that cell.',
        'kit.hexCell.walls': 'a honeycomb is two brick walls laid over each other',
        'kit.hexCell.first': 'nearest middle in the first wall',
        'kit.hexCell.second': 'nearest middle in the second one, shifted half a brick',

        'kit.picture': 'The colour of a picture at the spot p, with alpha 0 outside of it. size is half its height.',
        'kit.picture.st': '0 to 1 across it, 1 is its top',
        'kit.picture.side': 'pixels to its nearest side',

        'kit.sparks': 'Small lights that drift out from the middle and twinkle. drift and blink are clocks, give them (speed * iTime).',
        'kit.sparks.step': 'a turn by the golden angle',
        'kit.sparks.pace': 'each one drifts at its own pace',
        'kit.sparks.trip': '0 in the middle, 1 past the edge',
        'kit.sparks.reach': 'the soft rim reaches 2.5 times the size',
        'kit.sparks.dot': 'a soft dot, 1 in its middle',
        'kit.sparks.flick': 'each one blinks at its own moment',

        'kit.soundBars': 'A ring of bars that follow the sound: 1 on a bar and 0 beside it. The low sounds are at the top.',
        'kit.soundBars.turn': '0 to 1 once around, clockwise from the top',
        'kit.soundBars.mirror': 'both halves run from the top to the bottom',
        'kit.soundBars.slot': 'which bar, and where across it',
        'kit.soundBars.level': 'how loud this bar is, low sounds first',
        'kit.soundBars.edges': 'how far it is to the side of the bar, and to its two ends',

        'kit.signal.beats': 'goes up by 1 on every beat',
        'kit.signal.beat': '1 on every beat, then fades',
        'kit.signal.bass': 'the low sounds',
        'kit.signal.mids': 'the middle sounds',
        'kit.signal.highs': 'the high sounds',
        'kit.signal.level': 'all the sound',
        'kit.signal.bt': 's since the boop, an old boop does not count',
        'kit.signal.kick': '1 right when booped, then fades',

        'kit.driver.bass': 'the low sounds',
        'kit.driver.bass.hint': 'Grows with the bass and the kick drum',
        'kit.driver.mids': 'the middle sounds',
        'kit.driver.mids.hint': 'Grows with voices and most instruments',
        'kit.driver.highs': 'the high sounds',
        'kit.driver.highs.hint': 'Grows with hats, claps and hiss',
        'kit.driver.level': 'all the sound',
        'kit.driver.level.hint': 'Grows when the room gets loud',
        'kit.driver.beat': 'every beat',
        'kit.driver.beat.hint': 'Jumps on every beat of the bpm suit slider, then settles',
        'kit.driver.boop': 'while booped',
        'kit.driver.boop.hint': 'Eases in while the nose is booped and back out after',
        'kit.driver.kick': 'a kick when booped',
        'kit.driver.kick.hint': 'Jumps right when the boop starts, then settles',
        'kit.driver.sway': 'sways back and forth',
        'kit.driver.sway.hint': 'Swings gently around its value, all the time',
        'kit.driver.spin': 'keeps turning',
        'kit.driver.spin.hint': 'Turns all the time, for angles only'
    });

    var kit = SM.kit = {};

    // the engine's audio_capture.max_freq_hz when config.yaml does not say
    kit.audioTopHz = 6000.0;

    function pad(text, column) {
        while (text.length < column) { text += ' '; }
        return text;
    }

    // Lines are a string of code, [code, key of its comment], or [indent, key]
    // for a comment on a line of its own. The comments behind code go in one
    // column, a very long line keeps its comment to itself.
    function layout(lines) {
        var column = 0;
        function alone(l) { return !l[0].trim(); }
        lines.forEach(function (l) {
            if (typeof l !== 'string' && !alone(l) && l[0].length + 3 <= 80) { column = Math.max(column, l[0].length + 3); }
        });
        return lines.map(function (l) {
            if (typeof l === 'string') { return l; }
            if (alone(l)) { return l[0] + '// ' + SM.t(l[1]); }
            return pad(l[0], Math.max(column, l[0].length + 3)) + '// ' + SM.t(l[1]);
        }).join('\n');
    }

    // ---- the helpers, in the order they are written to a file. A helper
    // only ever uses helpers that come before it. A file keeps the helpers it
    // was saved with, so never change what one takes or gives back. Add a new
    // one under another name instead.
    kit.functions = {};

    function add(id, lines, extra) {
        var item = {
            deps: (extra && extra.deps) || [],
            builtins: (extra && extra.builtins) || [],
            uses: { sampler: (extra && extra.sampler) || [], suit: (extra && extra.suit) || [] }
        };
        // text is read at the moment it is asked for, so it follows SM.strings.lang
        Object.defineProperty(item, 'text', {
            enumerable: true,
            get: function () { return kit.textOf(id); }
        });
        Object.defineProperty(item, 'lines', { enumerable: false, value: lines });
        kit.functions[id] = item;
    }

    // The text of one helper. opts.audioTopHz sets the number in AUDIO_TOP_HZ.
    kit.textOf = function (id, opts) {
        var item = kit.functions[id];
        if (!item) { return ''; }
        if (id === 'AUDIO_TOP_HZ') {
            var hz = opts && typeof opts.audioTopHz === 'number' && opts.audioTopHz > 20 ? opts.audioTopHz : kit.audioTopHz;
            return 'const float AUDIO_TOP_HZ = ' + SM.util.fmt(hz, 1) + ';   // ' + SM.t('kit.AUDIO_TOP_HZ');
        }
        return '// ' + SM.t('kit.' + id) + '\n' + layout(item.lines);
    };

    add('AUDIO_TOP_HZ', []);

    add('rot2D', [
        'vec2 rot2D(vec2 p, float a) {',
        '    float c = cos(a), s = sin(a);',
        '    return vec2(c * p.x + s * p.y, c * p.y - s * p.x);',
        '}'
    ]);

    add('fill', [
        'float fill(float d, float aa) {',
        '    return 1.0 - smoothstep(-aa, aa, d);',
        '}'
    ]);

    add('outline', [
        'float outline(float d, float width) {',
        '    return abs(d) - 0.5 * width;',
        '}'
    ]);

    add('glow', [
        'float glow(float d, float size) {',
        '    return exp(-max(d, 0.0) / max(size, 0.0001));',
        '}'
    ]);

    add('hue', [
        'vec3 hue(float t) {',
        '    return clamp(abs(fract(t + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);',
        '}'
    ]);

    add('around', [
        'vec2 around(vec2 p, int n, int i) {',
        '    float slice = TAU / float(max(n, 1));',
        ['    float a = atan(p.x, p.y);', 'kit.around.angle'],
        ['    a = mod(a + 0.5 * slice, slice) - 0.5 * slice;', 'kit.around.fold'],
        ['    a -= float(i) * slice * sign(a);', 'kit.around.next'],
        '    return length(p) * vec2(sin(a), cos(a));',
        '}'
    ]);

    add('sdHexagon', [
        'float sdHexagon(vec2 p, float r) {',
        ['    const vec2 n = vec2(0.8660254, -0.5);', 'kit.sdHexagon.normal'],
        ['    p = abs(p);', 'kit.sdHexagon.quarters'],
        ['    p -= 2.0 * max(dot(p, n), 0.0) * n;', 'kit.sdHexagon.fold'],
        ['    p.x -= clamp(p.x, -0.5773503 * r, 0.5773503 * r);', 'kit.sdHexagon.near'],
        '    return length(vec2(p.x, p.y - r)) * sign(p.y - r);',
        '}'
    ]);

    add('sdTriangle', [
        'float sdTriangle(vec2 p, float r) {',
        ['    const vec2 n = vec2(0.5, 0.8660254);', 'kit.sdTriangle.normal'],
        ['    p.x = abs(p.x);', 'kit.sdTriangle.halves'],
        ['    p -= 2.0 * max(dot(p, n), 0.0) * n;', 'kit.sdTriangle.fold'],
        ['    p.x -= clamp(p.x, -1.7320508 * r, 1.7320508 * r);', 'kit.sdTriangle.near'],
        '    return length(vec2(p.x, p.y + r)) * sign(-r - p.y);',
        '}'
    ]);

    add('sdBox', [
        'float sdBox(vec2 p, vec2 halfSize, float corner) {',
        '    vec2 q = abs(p) - halfSize + corner;',
        '    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;',
        '}'
    ]);

    add('sdStar', [
        'float sdStar(vec2 p, float r, int n, float inner) {',
        '    r = max(r, 0.0001);',
        ['    float slice = 3.14159265 / float(max(n, 2));', 'kit.sdStar.slice'],
        ['    float a = abs(mod(atan(p.x, p.y) + slice, 2.0 * slice) - slice);', 'kit.sdStar.fold'],
        '    p = length(p) * vec2(sin(a), cos(a));',
        '    vec2 tip = vec2(0.0, r);',
        ['    vec2 e = r * inner * vec2(sin(slice), cos(slice)) - tip;', 'kit.sdStar.side'],
        '    vec2 w = p - tip;',
        ['    vec2 q = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);', 'kit.sdStar.near'],
        '    return length(q) * sign(e.x * w.y - e.y * w.x);',
        '}'
    ]);

    add('sdHeart', [
        'float sdHeart(vec2 p, float r) {',
        ['    float u = 0.9061 * max(r, 0.0001);', 'kit.sdHeart.unit'],
        '    vec2 q = vec2(abs(p.x), p.y + 0.1036 * u) / u;',
        ['    if (q.x + q.y > 1.0) return (length(q - 0.5) - 0.7071068) * u;', 'kit.sdHeart.bump'],
        ['    vec2 a = q - vec2(0.0, 1.0);', 'kit.sdHeart.dip'],
        ['    vec2 b = q - vec2(0.0, -1.0) - max(0.5 * (q.x + q.y + 1.0), 0.0);', 'kit.sdHeart.side'],
        '    return sqrt(min(dot(a, a), dot(b, b))) * sign(q.x - q.y - 1.0) * u;',
        '}'
    ]);

    add('sdBar', [
        'float sdBar(vec2 p, float len, float width) {',
        '    float h = max(len - 0.5 * width, 0.0);',
        ['    p.x -= clamp(p.x, -h, h);', 'kit.sdBar.near'],
        '    return length(p) - 0.5 * width;',
        '}'
    ]);

    add('sdArc', [
        'float sdArc(vec2 p, float r, float part, float width) {',
        ['    float a = 3.14159265 * clamp(part, 0.0, 0.9999);', 'kit.sdArc.half'],
        ['    vec2 end = r * vec2(sin(a), cos(a));', 'kit.sdArc.end'],
        '    p.x = abs(p.x);',
        '    float d = end.y * p.x < end.x * p.y ? abs(length(p) - r) : length(p - end);',
        '    return d - 0.5 * width;',
        '}'
    ]);

    add('hash21', [
        'float hash21(vec2 p) {',
        '    vec3 q = fract(p.xyx * vec3(0.7548, 0.5698, 0.4142));',
        '    q += dot(q, q.yzx + 23.71);',
        '    return fract((q.x + q.y) * q.z);',
        '}'
    ]);

    add('noise21', [
        'float noise21(vec2 p) {',
        '    vec2 i = floor(p);',
        '    vec2 f = fract(p);',
        ['    f = f * f * (3.0 - 2.0 * f);', 'kit.noise21.ease'],
        '    float low = mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x);',
        '    float high = mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x);',
        '    return mix(low, high, f.y);',
        '}'
    ], { deps: ['hash21'] });

    add('loud', [
        'float loud(float lowHz, float highHz) {',
        ['    float a = log(lowHz / 20.0) / log(AUDIO_TOP_HZ / 20.0);', 'kit.loud.place'],
        '    float b = log(highHz / 20.0) / log(AUDIO_TOP_HZ / 20.0);',
        '    float sum = 0.0;',
        '    for (int i = 0; i < 6; i++) {',
        '        float x = clamp(mix(a, b, (float(i) + 0.5) / 6.0), 0.0, 1.0);',
        '        sum += texture(iChannel0, vec2((x * 511.0 + 0.5) / 512.0, 0.25)).r;',
        '    }',
        '    return sum / 6.0;',
        '}'
    ], { deps: ['AUDIO_TOP_HZ'], sampler: ['iChannel0'] });

    add('beatPulse', [
        'float beatPulse(float beats) {',
        '    float f = 1.0 - fract(beats);',
        '    return f * f * f;',
        '}'
    ]);

    add('hexCell', [
        'vec3 hexCell(vec2 p) {',
        ['    const vec2 s = vec2(1.0, 1.7320508);', 'kit.hexCell.walls'],
        ['    vec2 a = s * floor(p / s + 0.5);', 'kit.hexCell.first'],
        ['    vec2 b = s * (floor(p / s) + 0.5);', 'kit.hexCell.second'],
        '    vec2 c = dot(p - a, p - a) < dot(p - b, p - b) ? a : b;',
        '    vec2 q = abs(p - c);',
        '    return vec3(c, 0.5 - max(q.x, 0.5 * q.x + 0.8660254 * q.y));',
        '}'
    ]);

    add('picture', [
        'vec4 picture(sampler2D image, vec2 p, float size) {',
        '    vec2 px = vec2(textureSize(image, 0));',
        ['    vec2 st = p / (2.0 * max(size, 0.0001)) * vec2(px.y / px.x, 1.0) + 0.5;', 'kit.picture.st'],
        ['    vec2 side = (0.5 - abs(st - 0.5)) / fwidth(st);', 'kit.picture.side'],
        '    vec4 c = texture(image, st);',
        '    c.a *= clamp(min(side.x, side.y), 0.0, 1.0);',
        '    return c;',
        '}'
    ]);

    add('sparks', [
        'float sparks(vec2 p, int amount, float size, float drift, float blink) {',
        ['    const mat2 STEP = mat2(-0.7373688, 0.6754903, -0.6754903, -0.7373688);', 'kit.sparks.step'],
        ['    float inv = 0.16 / max(size * size, 0.000001);', 'kit.sparks.reach'],
        '    vec2 dir = vec2(0.0, 1.0);',
        '    float light = 0.0;',
        '    for (int i = 0; i < 200; i++) {',
        '        if (i >= amount) break;',
        '        float k = float(i);',
        ['        float pace = 1.2 + 1.3 * fract(k * 0.5698403);', 'kit.sparks.pace'],
        ['        float trip = fract(k * 0.7548777 + drift * pace);', 'kit.sparks.trip'],
        '        vec2 q = p - dir * (0.02 + 0.56 * trip);',
        ['        float spot = max(1.0 - dot(q, q) * inv, 0.0);', 'kit.sparks.dot'],
        '        spot *= spot;',
        ['        float flick = abs(fract(k * 0.4142136 + blink) * 2.0 - 1.0);', 'kit.sparks.flick'],
        '        light += spot * spot * flick * flick * min(trip * 8.0, 1.0);',
        '        dir = STEP * dir;',
        '    }',
        '    return light;',
        '}'
    ]);

    add('soundBars', [
        'float soundBars(vec2 p, int n, float radius, float height, float gap, bool mirror, float aa) {',
        '    float count = float(max(n, 2));',
        ['    float turn = fract(atan(p.x, p.y) / TAU);', 'kit.soundBars.turn'],
        ['    if (mirror) {', 'kit.soundBars.mirror'],
        '        turn = 1.0 - abs(2.0 * turn - 1.0);',
        '        count = floor(0.5 * count);',
        '    }',
        ['    float slot = turn * count;', 'kit.soundBars.slot'],
        '    float place = (min(floor(slot), count - 1.0) + 0.5) / count;',
        ['    float lvl = texture(iChannel0, vec2(0.14 + 0.84 * place, 0.25)).r;', 'kit.soundBars.level'],
        '    float dist = length(p);',
        '    float slotWidth = (mirror ? 0.5 : 1.0) * TAU * dist / count;',
        ['    ', 'kit.soundBars.edges'],
        '    float across = (abs(fract(slot) - 0.5) - 0.5 * (1.0 - gap)) * slotWidth;',
        '    float along = max(radius - dist, dist - radius - max(height * lvl, 0.004));',
        '    return fill(max(across, along), aa);',
        '}'
    ], { deps: ['fill'], sampler: ['iChannel0'] });

    // ---- signals: the lines of the "signals" section of main(), in print order
    kit.signals = {};

    function signal(id, code, deps) {
        var item = {
            deps: {
                signals: deps.signals || [],
                kit: deps.kit || [],
                builtins: deps.builtins || [],
                suit: deps.suit || [],
                sampler: deps.sampler || [],
                sums: deps.sums || []
            }
        };
        Object.defineProperty(item, 'code', { enumerable: false, value: code });
        Object.defineProperty(item, 'line', {
            enumerable: true,
            get: function () {
                // the columns the comments of the file line up in
                var column = code.length + 2 <= 47 ? 47 : (code.length + 3 <= 56 ? 56 : code.length + 3);
                return pad(code, column) + '// ' + SM.t('kit.signal.' + id);
            }
        });
        kit.signals[id] = item;
    }

    var SOUND = { kit: ['loud'], suit: ['audioReact'], sampler: ['iChannel0'] };
    var SOUND_TOP = { kit: ['loud', 'AUDIO_TOP_HZ'], suit: ['audioReact'], sampler: ['iChannel0'] };

    signal('beats', 'float beats = bpmPhase / 60.0;', { suit: ['bpm'], sums: ['bpmPhase'] });
    signal('beat', 'float beat = beatPulse(beats);', { signals: ['beats'], kit: ['beatPulse'] });
    signal('bass', 'float bass = loud(45.0, 150.0) * audioReact;', SOUND);
    signal('mids', 'float mids = loud(150.0, 800.0) * audioReact;', SOUND);
    signal('highs', 'float highs = loud(800.0, AUDIO_TOP_HZ) * audioReact;', SOUND_TOP);
    signal('level', 'float level = loud(45.0, AUDIO_TOP_HZ) * audioReact;', SOUND_TOP);
    // An older renderer never fills iBoopTime, so there it is always 0. That must not count as
    // a boop, or everything that follows one would stay lit. Hence more than 0, not 0 or more.
    signal('bt', 'float bt = (iBoopTime > 0.0 && iBoopTime < iTime) ? iBoopTime : 100.0;', { builtins: ['iBoopTime', 'iTime'] });
    signal('kick', 'float kick = exp(-bt * 4.0);', { signals: ['bt'] });

    // ---- drivers: what a number of a layer can follow, in the order they are printed
    kit.drivers = {};

    function driver(id, fields) {
        var item = { signal: fields.signal, builtin: fields.builtin, angleOnly: !!fields.angleOnly };
        Object.defineProperty(item, 'label', { enumerable: true, get: function () { return SM.t('kit.driver.' + id); } });
        Object.defineProperty(item, 'hint', { enumerable: true, get: function () { return SM.t('kit.driver.' + id + '.hint'); } });
        kit.drivers[id] = item;
    }

    driver('bass', { signal: 'bass' });
    driver('mids', { signal: 'mids' });
    driver('highs', { signal: 'highs' });
    driver('level', { signal: 'level' });
    driver('beat', { signal: 'beat' });
    driver('boop', { builtin: 'iBoop' });
    driver('kick', { signal: 'kick' });
    driver('sway', { builtin: 'iTime' });
    driver('spin', { builtin: 'iTime', angleOnly: true });

    // ---- the suit sliders the tool makes by itself, with their config.yaml defaults.
    // Clone one before changing it.
    kit.standardSuit = {
        mainColor: {
            name: 'mainColor', perFin: false, type: 'vec3', value: [0.0, 0.35, 1.0], min: 0.0, max: 1.0, step: 0.01,
            rainbow: true, externalColor: true
        },
        accentColor: {
            name: 'accentColor', perFin: false, type: 'vec3', value: [1.0, 0.2, 0.6], min: 0.0, max: 1.0, step: 0.01,
            rainbow: true, externalColorAnalogous: true
        },
        bpm: { name: 'bpm', perFin: false, type: 'float', value: 120.0, min: 40.0, max: 220.0, step: 1.0 },
        audioReact: { name: 'audioReact', perFin: false, type: 'float', value: 1.0, min: 0.0, max: 2.0, step: 0.05 }
    };

    // ---- small readers shared with blocks.js and doc.js

    // GLSL without its comments. Line breaks stay, so line numbers do too. Both kinds of
    // comment are looked for in one go, because each can hold what looks like the other.
    kit.stripComments = function (text) {
        return String(text).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, function (m) {
            return m.charAt(1) === '/' ? '' : m.replace(/[^\n]/g, ' ');
        });
    };

    // every name used in a piece of GLSL, as a map name -> true
    kit.identifiers = function (text) {
        var found = {};
        var list = kit.stripComments(text).match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
        for (var i = 0; i < list.length; i++) { found[list[i]] = true; }
        return found;
    };

    function inOrder(map, wanted) {
        return Object.keys(map).filter(function (id) { return wanted[id]; });
    }

    function pushNew(list, items) {
        (items || []).forEach(function (x) { if (list.indexOf(x) < 0) { list.push(x); } });
    }

    // Everything a piece of main() code needs, found by the names it uses and
    // followed through the kit's and the signals' own needs. kit and signals
    // come back in catalogue order, which is also a valid order to write them.
    kit.needsOf = function (code) {
        var ids = kit.identifiers(code);
        var wantKit = {}, wantSignal = {};
        var out = { kit: [], signals: [], builtins: [], suit: [], sampler: [], sums: [] };

        function needKit(id) {
            if (!kit.functions[id] || wantKit[id]) { return; }
            wantKit[id] = true;
            kit.functions[id].deps.forEach(needKit);
        }
        function needSignal(id) {
            if (!kit.signals[id] || wantSignal[id]) { return; }
            wantSignal[id] = true;
            kit.signals[id].deps.signals.forEach(needSignal);
            kit.signals[id].deps.kit.forEach(needKit);
        }
        Object.keys(ids).forEach(function (id) { needKit(id); needSignal(id); });

        out.signals = inOrder(kit.signals, wantSignal);
        out.kit = inOrder(kit.functions, wantKit);

        Object.keys(SM.engine.builtins).forEach(function (name) {
            if (ids[name] && name !== 'iResolution') { out.builtins.push(name); }
        });
        if (ids.iChannel0) { out.sampler.push('iChannel0'); }
        if (ids[SM.engine.feedbackSampler]) { out.sampler.push(SM.engine.feedbackSampler); }
        Object.keys(kit.standardSuit).forEach(function (name) {
            if (ids[name]) { out.suit.push(name); }
        });
        Object.keys(ids).forEach(function (name) {
            if (/[a-z0-9](Phase|Cycles)$/.test(name)) { out.sums.push(name); }
        });

        out.signals.forEach(function (id) {
            var deps = kit.signals[id].deps;
            pushNew(out.builtins, deps.builtins);
            pushNew(out.suit, deps.suit);
            pushNew(out.sampler, deps.sampler);
            pushNew(out.sums, deps.sums);
        });
        out.kit.forEach(function (id) {
            var item = kit.functions[id];
            pushNew(out.builtins, item.builtins);
            pushNew(out.suit, item.uses.suit);
            pushNew(out.sampler, item.uses.sampler);
        });
        return out;
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.kit; }
})(typeof window !== 'undefined' ? window : globalThis);
