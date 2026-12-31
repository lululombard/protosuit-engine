// Shader maker, the starters: the animations a new file can begin with.
// Each one is built through SM.doc, the same way the page builds a file, so
// a starter is always a valid tool-made file with its config entry.
(function (root) {
    'use strict';

    if (typeof require !== 'undefined') {
        if (!root.SM) { require('./core.js'); }
        if (!root.SM.kit) { require('./kit.js'); }
        if (!root.SM.blocks) { require('./blocks.js'); }
        if (!root.SM.doc) { require('./doc.js'); }
    }
    var SM = root.SM = root.SM || {};

    SM.strings.add('en', {
        'starters.blank.name': 'Blank',
        'starters.blank.hint': 'An empty fin. Add the layers you want.',

        'starters.hexBeacon.name': 'Hex beacon',
        'starters.hexBeacon.hint': 'A hexagon that keeps turning, a core that grows with the bass and the beat, and a wave on every boop.',
        'starters.hexBeacon.ring': 'ring',
        'starters.hexBeacon.core': 'core',
        'starters.hexBeacon.shockwave': 'shockwave',

        'starters.soundRing.name': 'Sound ring',
        'starters.soundRing.hint': 'A ring of bars that dance to the music around a circle that pulses with the bass.',
        'starters.soundRing.bars': 'bars',
        'starters.soundRing.pulse': 'pulse',

        'starters.honeycomb.name': 'Honeycomb',
        'starters.honeycomb.hint': 'A honeycomb that twinkles behind a hexagon that lights up on every beat.',
        'starters.honeycomb.comb': 'comb',
        'starters.honeycomb.window': 'window',
        'starters.honeycomb.centre': 'centre',

        'starters.radar.name': 'Radar',
        'starters.radar.hint': 'A beam that sweeps over faint rings, with an arc that turns the other way.',
        'starters.radar.rings': 'rings',
        'starters.radar.beam': 'beam',
        'starters.radar.arc': 'arc',

        'starters.hearts.name': 'Hearts',
        'starters.hearts.hint': 'A heart that beats in the middle of a ring of small hearts. A boop makes it jump.',
        'starters.hearts.small': 'small hearts',
        'starters.hearts.heart': 'heart',

        'starters.comet.name': 'Comet',
        'starters.comet.hint': 'Two stars that chase each other through sparks and leave a trail behind.',
        'starters.comet.trails': 'trails',
        'starters.comet.sparks': 'sparks',
        'starters.comet.stars': 'stars'
    });

    function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

    // one suit slider with a value of its own on each fin
    function perFin(name, type, left, right, min, max, step) {
        return {
            name: name, perFin: true,
            left: { type: type, value: left, min: min, max: max, step: step },
            right: { type: type, value: right, min: min, max: max, step: step }
        };
    }

    // a standard colour of the suit with another colour to start from
    function colour(name, rgb) {
        var entry = SM.util.deepClone(SM.kit.standardSuit[name]);
        entry.value = rgb;
        return entry;
    }

    // The starters. layers lists them bottom first, the way they are drawn.
    // name is the key of the layer's name, the numbers are the ones that
    // differ from what a new layer of that kind starts with. sliders replaces
    // the config entry of a suit slider that needs more than its default.
    // key is what the animation is called in config.yaml, and its file name.
    // It stays clear of the animations the suit comes with (blank and radar
    // are two of them), so that a new file never lands on an old one.
    var STARTERS = [
        {
            id: 'blank', key: 'my_animation', emoji: '\u2B1B',
            background: [0.0, 0.0, 0.0],
            layers: []
        },
        {
            id: 'hexBeacon', key: 'hex_beacon', emoji: '\uD83D\uDD06',
            background: [0.01, 0.015, 0.03],
            layers: [
                {
                    kind: 'hexagon', name: 'ring',
                    spec: { flags: ['outline', 'glow'], follows: { turn: ['spin'] }, binds: { colour: 'mainColor', turnSpeed: 'spinSpeed' } },
                    values: { size: 0.31, thickness: 0.025, glowSize: 0.05, turnSpeed: 0.05 }
                },
                {
                    kind: 'hexagon', name: 'core',
                    spec: { flags: ['filled', 'glow'], follows: { size: ['bass', 'beat'] }, binds: { colour: 'accentColor' } },
                    values: { size: 0.07, glowSize: 0.06, sizeBass: 0.1, sizeBeat: 0.03 }
                },
                {
                    kind: 'shockwave', name: 'shockwave',
                    spec: { flags: ['hex', 'flash'], binds: { colour: 'mainColor' } },
                    values: { speed: 0.9, thickness: 0.03, flash: 0.25 }
                }
            ],
            sliders: {
                // the two fins turn against each other
                spinSpeed: function () { return perFin('spinSpeed', 'float', 0.05, -0.05, -0.5, 0.5, 0.01); }
            }
        },
        {
            id: 'soundRing', key: 'sound_ring', emoji: '\uD83C\uDFB5',
            background: [0.0, 0.01, 0.03],
            layers: [
                {
                    kind: 'spectrum', name: 'bars',
                    spec: { flags: ['mirror'], binds: { colour: 'mainColor' } },
                    values: { bars: 56, radius: 0.24, height: 0.2, gap: 0.4, bright: 1.2 }
                },
                {
                    kind: 'circle', name: 'pulse',
                    spec: { flags: ['outline', 'glow'], follows: { size: ['bass', 'beat'] }, binds: { colour: 'accentColor' } },
                    values: { size: 0.13, thickness: 0.02, glowSize: 0.06, sizeBass: 0.07, sizeBeat: 0.02 }
                }
            ]
        },
        {
            id: 'honeycomb', key: 'honeycomb', emoji: '\uD83C\uDF6F',
            background: [0.0, 0.01, 0.02],
            layers: [
                {
                    kind: 'hexgrid', name: 'comb',
                    spec: { flags: ['lines', 'cells', 'twinkle'], binds: { colour: 'mainColor' } },
                    values: { cells: 9.0, line: 0.08, speed: 0.6, amount: 0.45, bright: 0.7 }
                },
                {
                    kind: 'hexagon', name: 'window',
                    spec: { flags: ['filled', 'cut'], binds: {} },
                    values: { size: 0.17, bright: 1.0 }
                },
                {
                    kind: 'hexagon', name: 'centre',
                    spec: { flags: ['outline', 'glow'], follows: { bright: ['beat'] }, binds: { colour: 'accentColor' } },
                    values: { size: 0.15, thickness: 0.03, glowSize: 0.06, bright: 0.7, brightBeat: 1.0 }
                }
            ],
            sliders: {
                mainColor: function () { return colour('mainColor', [1.0, 0.55, 0.0]); },
                accentColor: function () { return colour('accentColor', [1.0, 0.85, 0.35]); }
            }
        },
        {
            id: 'radar', key: 'radar_sweep', emoji: '\uD83D\uDCE1',
            background: [0.0, 0.015, 0.02],
            layers: [
                {
                    kind: 'rings', name: 'rings',
                    spec: { flags: ['glow'], binds: { colour: 'mainColor' } },
                    values: { spacing: 0.12, speed: 0.0, thickness: 0.006, fade: 0.2, glowSize: 0.01, bright: 0.35 }
                },
                {
                    kind: 'sweep', name: 'beam',
                    spec: { flags: ['glow'], binds: { colour: 'mainColor' } },
                    values: { turnSpeed: 0.3, tail: 0.4, inner: 0.03, outer: 0.48, bright: 1.0 }
                },
                {
                    kind: 'arc', name: 'arc',
                    spec: { flags: ['glow'], follows: { turn: ['spin'] }, binds: { colour: 'accentColor' } },
                    values: { size: 0.42, opening: 0.18, thickness: 0.02, glowSize: 0.03, turnSpeed: -0.12 }
                }
            ],
            sliders: {
                mainColor: function () { return colour('mainColor', [0.1, 1.0, 0.4]); },
                accentColor: function () { return colour('accentColor', [1.0, 0.7, 0.1]); }
            }
        },
        {
            id: 'hearts', key: 'hearts', emoji: '\uD83D\uDC96',
            background: [0.03, 0.0, 0.015],
            layers: [
                {
                    kind: 'heart', name: 'small',
                    spec: { flags: ['filled', 'glow', 'around'], follows: { size: ['beat'], orbit: ['spin'] }, binds: { colour: 'accentColor' } },
                    values: { count: 8, away: 0.34, size: 0.045, glowSize: 0.03, bright: 0.9, sizeBeat: 0.015, orbitSpeed: 0.04 }
                },
                {
                    kind: 'heart', name: 'heart',
                    spec: { flags: ['filled', 'glow'], follows: { size: ['beat', 'kick'] }, binds: { colour: 'mainColor' } },
                    values: { size: 0.15, glowSize: 0.07, sizeBeat: 0.025, sizeKick: 0.07 }
                }
            ],
            sliders: {
                mainColor: function () { return colour('mainColor', [1.0, 0.08, 0.25]); },
                accentColor: function () { return colour('accentColor', [1.0, 0.4, 0.7]); }
            }
        },
        {
            id: 'comet', key: 'comet', emoji: '\uD83C\uDF20',
            background: [0.0, 0.0, 0.02],
            layers: [
                {
                    kind: 'sparks', name: 'sparks',
                    spec: { flags: [], binds: { colour: 'accentColor' } },
                    values: { amount: 30, size: 0.008, speed: 0.06, twinkle: 1.5, bright: 0.6 }
                },
                {
                    kind: 'star', name: 'stars',
                    spec: { flags: ['filled', 'glow', 'around'], follows: { orbit: ['spin'], turn: ['spin'] }, binds: { colour: 'mainColor' } },
                    values: { count: 2, away: 0.27, size: 0.055, points: 5, inner: 0.42, glowSize: 0.02, orbitSpeed: 0.3, turnSpeed: -0.1 }
                },
                {
                    // in front of the ones that leave a trail. Behind them it would add up to white.
                    kind: 'trails', name: 'trails',
                    values: { keep: 0.95, zoom: 1.006, twist: 0.0 }
                }
            ],
            sliders: {
                mainColor: function () { return colour('mainColor', [0.45, 0.8, 1.0]); },
                accentColor: function () { return colour('accentColor', [1.0, 0.75, 0.25]); }
            }
        }
    ];

    function build(def, opts) {
        var name = SM.t('starters.' + def.id + '.name');
        var made = SM.doc.newDocument({
            title: name,
            background: def.background,
            audioTopHz: opts && opts.audioTopHz,
            layers: def.layers.map(function (l) {
                return { kind: l.kind, name: SM.t('starters.' + def.id + '.' + l.name), spec: l.spec, values: l.values };
            })
        });
        return {
            text: made.text,
            animation: {
                key: def.key, name: name, emoji: def.emoji, type: 'base',
                leftShader: def.key + '.glsl', rightShader: def.key + '.glsl',
                renderScale: 1, transitionShader: undefined,
                resources: made.config.resources,
                uniforms: made.config.uniforms.map(function (u) {
                    return def.sliders && own(def.sliders, u.name) ? def.sliders[u.name]() : u;
                })
            }
        };
    }

    var starters = SM.starters = { list: [] };

    STARTERS.forEach(function (def) {
        var item = {
            id: def.id,
            emoji: def.emoji,
            // gives {text, animation}: the .glsl file and its config entry. opts: {audioTopHz}
            build: function (opts) { return build(def, opts); }
        };
        Object.defineProperty(item, 'name', { enumerable: true, get: function () { return SM.t('starters.' + def.id + '.name'); } });
        Object.defineProperty(item, 'hint', { enumerable: true, get: function () { return SM.t('starters.' + def.id + '.hint'); } });
        starters.list.push(item);
    });

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.starters; }
})(typeof window !== 'undefined' ? window : globalThis);
