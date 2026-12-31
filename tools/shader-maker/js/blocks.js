// Shader maker, the layer catalogue: every kind of layer a person can add,
// its sliders (knobs), and the GLSL the tool writes for it.
// Text in, text out. Nothing here touches the page or the suit.
(function (root) {
    'use strict';

    if (typeof require !== 'undefined') {
        if (!root.SM) { require('./core.js'); }
        if (!root.SM.kit) { require('./kit.js'); }
    }
    var SM = root.SM = root.SM || {};
    var util = SM.util;
    var kit = SM.kit;

    SM.strings.add('en', {
        // ---- kinds, as shown in the "add a layer" dialog
        'blocks.kind.circle': 'Circle',
        'blocks.kind.circle.hint': 'A round shape, as a ring or filled in',
        'blocks.kind.hexagon': 'Hexagon',
        'blocks.kind.hexagon.hint': 'Six sides, as an outline or filled in',
        'blocks.kind.triangle': 'Triangle',
        'blocks.kind.triangle.hint': 'Three sides, with its point up',
        'blocks.kind.square': 'Square',
        'blocks.kind.square.hint': 'Four sides, and you can round the corners',
        'blocks.kind.star': 'Star',
        'blocks.kind.star.hint': 'A star with as many points as you like',
        'blocks.kind.heart': 'Heart',
        'blocks.kind.heart.hint': 'A heart, filled in or as an outline',
        'blocks.kind.bar': 'Bar',
        'blocks.kind.bar.hint': 'A straight bar with round ends',
        'blocks.kind.arc': 'Arc',
        'blocks.kind.arc.hint': 'A part of a circle line',
        'blocks.kind.rings': 'Rings',
        'blocks.kind.rings.hint': 'Rings that travel out from the middle',
        'blocks.kind.shockwave': 'Shockwave',
        'blocks.kind.shockwave.hint': 'One ring that runs to the edge on every boop',
        'blocks.kind.hexgrid': 'Honeycomb',
        'blocks.kind.hexgrid.hint': 'A honeycomb whose cells light up',
        'blocks.kind.sweep': 'Radar sweep',
        'blocks.kind.sweep.hint': 'A radar beam that turns',
        'blocks.kind.spectrum': 'Sound bars',
        'blocks.kind.spectrum.hint': 'A ring of bars that follow the music',
        'blocks.kind.sparks': 'Sparks',
        'blocks.kind.sparks.hint': 'Small lights that twinkle and drift out',
        'blocks.kind.backdrop': 'Backdrop',
        'blocks.kind.backdrop.hint': 'A soft light behind everything',
        'blocks.kind.picture': 'Picture',
        'blocks.kind.picture.hint': 'An image from assets/images',
        'blocks.kind.trails': 'Trails',
        'blocks.kind.trails.hint': 'Keeps a bit of the last frame, so what moves below it leaves a trail',
        'blocks.kind.code': 'Your own code',
        'blocks.kind.code.hint': 'A blank layer that you write yourself',

        // ---- flags (the tick boxes of a layer)
        'blocks.flag.filled': 'filled in',
        'blocks.flag.filled.hint': 'The whole shape is lit',
        'blocks.flag.outline': 'outline',
        'blocks.flag.outline.hint': 'Only the line around the shape is lit',
        'blocks.flag.glow': 'glow',
        'blocks.flag.glow.hint': 'A soft light around it',
        'blocks.flag.around': 'copies around the middle',
        'blocks.flag.around.hint': 'Several copies in a ring',
        'blocks.flag.rainbow': 'rainbow',
        'blocks.flag.rainbow.hint': 'All the colours around the middle, slowly turning',
        'blocks.flag.over': 'paints over',
        'blocks.flag.over.hint': 'Covers what is below instead of adding light to it',
        'blocks.flag.cut': 'cuts out',
        'blocks.flag.cut.hint': 'Removes the light of what is below',
        'blocks.flag.hex': 'hexagon rings',
        'blocks.flag.hex.hint': 'Six sided rings instead of round ones',
        'blocks.flag.inward': 'inward',
        'blocks.flag.inward.hint': 'The rings travel to the middle instead of away from it',
        'blocks.flag.flash': 'flash',
        'blocks.flag.flash.hint': 'The whole fin lights up for a moment on the boop',
        'blocks.flag.lines': 'cell borders',
        'blocks.flag.lines.hint': 'Draws the lines between the cells',
        'blocks.flag.cells': 'whole cells',
        'blocks.flag.cells.hint': 'Lights whole cells',
        'blocks.flag.twinkle': 'random flicker',
        'blocks.flag.twinkle.hint': 'Every cell blinks at its own moment',
        'blocks.flag.wave': 'a wave',
        'blocks.flag.wave.hint': 'A wave of light runs out from the middle',
        'blocks.flag.sound': 'the sound',
        'blocks.flag.sound.hint': 'Low sounds light the middle, high sounds the edge',
        'blocks.flag.mirror': 'same on both halves',
        'blocks.flag.mirror.hint': 'The left half shows the same bars as the right half',
        'blocks.flag.tint': 'one colour',
        'blocks.flag.tint.hint': 'Uses how bright the picture is as a mask and paints it in the colour',

        'blocks.group.style': 'Style',
        'blocks.group.blend': 'How it mixes',
        'blocks.group.blend.none': 'adds light',
        'blocks.group.blend.none.hint': 'Its light is added to what is below',
        'blocks.group.drive': 'What lights the cells',

        // ---- knobs: the short name next to a slider
        'blocks.knob.at': 'Place',
        'blocks.knob.count': 'Copies',
        'blocks.knob.away': 'Away from the middle',
        'blocks.knob.orbit': 'Ring of copies',
        'blocks.knob.size': 'Size',
        'blocks.knob.corner': 'Round corners',
        'blocks.knob.points': 'Points',
        'blocks.knob.dents': 'Dents',
        'blocks.knob.width': 'Width',
        'blocks.knob.opening': 'Opening',
        'blocks.knob.thickness': 'Line width',
        'blocks.knob.glowSize': 'Glow size',
        'blocks.knob.bright': 'Brightness',
        'blocks.knob.turn': 'Angle',
        'blocks.knob.colour': 'Colour',
        'blocks.knob.spacing': 'Gap between rings',
        'blocks.knob.speed': 'Speed',
        'blocks.knob.fade': 'Fade to the edge',
        'blocks.knob.flash': 'Flash',
        'blocks.knob.cells': 'Cells across',
        'blocks.knob.line': 'Border width',
        'blocks.knob.lit': 'Cells that light',
        'blocks.knob.turnSpeed': 'Turn speed',
        'blocks.knob.tail': 'Tail',
        'blocks.knob.inner': 'Inner edge',
        'blocks.knob.outer': 'Outer edge',
        'blocks.knob.bars': 'Bars',
        'blocks.knob.radius': 'Ring size',
        'blocks.knob.height': 'Bar height',
        'blocks.knob.gap': 'Gap between bars',
        'blocks.knob.amount': 'How many',
        'blocks.knob.twinkle': 'Twinkle speed',
        'blocks.knob.centre': 'Brighter middle',
        'blocks.knob.keep': 'How much stays',
        'blocks.knob.zoom': 'Zoom',
        'blocks.knob.twist': 'Twist',
        'blocks.knob.image': 'Picture',
        'blocks.knob.dot': 'Dot',
        'blocks.knob.follow': '{param}, {driver}',
        'blocks.knob.swaySpeed': '{param}, sway speed',
        'blocks.knob.spinSpeed': '{param}, turn speed',

        // ---- knobs: the comment behind the number in the file
        'blocks.help.at': 'where its centre sits',
        'blocks.help.count': 'how many copies',
        'blocks.help.away': 'how far from the middle',
        'blocks.help.orbit': 'turns the whole ring of copies',
        'blocks.help.size.circle': 'radius',
        'blocks.help.size.hexagon': 'centre to flat side',
        'blocks.help.size.triangle': 'centre to flat side',
        'blocks.help.size.square': 'half side',
        'blocks.help.size.star': 'centre to tip',
        'blocks.help.size.heart': 'half height',
        'blocks.help.size.bar': 'half length',
        'blocks.help.size.arc': 'radius',
        'blocks.help.size.picture': 'half height',
        'blocks.help.size.sparks': 'how big one spark is',
        'blocks.help.corner': 'roundness, 1.0 makes it a circle',
        'blocks.help.points': 'how many points',
        'blocks.help.dents': 'how deep the dents go, smaller is deeper',
        'blocks.help.width': 'how thick the bar is',
        'blocks.help.opening': 'how much of the circle is drawn',
        'blocks.help.thickness': 'line width',
        'blocks.help.glowSize': 'how far the glow reaches',
        'blocks.help.bright': 'brightness',
        'blocks.help.turn': 'angle, 1.0 is a full turn',
        'blocks.help.colour': 'colour',
        'blocks.help.spacing': 'gap between rings',
        'blocks.help.speed.rings': 'how fast they travel',
        'blocks.help.speed.shockwave': 'how fast it runs to the edge',
        'blocks.help.speed.twinkle': 'flicker speed',
        'blocks.help.speed.wave': 'wave speed',
        'blocks.help.speed.sparks': 'drift speed',
        'blocks.help.fade': 'how much they fade toward the edge',
        'blocks.help.flash': 'how strong the flash is',
        'blocks.help.cells': 'how many cells across',
        'blocks.help.line': 'border width as part of a cell',
        'blocks.help.lit': 'how many cells light',
        'blocks.help.turnSpeed': 'turns per second',
        'blocks.help.tail': 'how long the tail is',
        'blocks.help.inner': 'where the beam starts',
        'blocks.help.outer': 'where the beam ends',
        'blocks.help.bars': 'how many bars',
        'blocks.help.radius': 'where the bars start',
        'blocks.help.height': 'how tall a loud bar gets',
        'blocks.help.gap': 'empty part between bars',
        'blocks.help.amount': 'how many sparks, more is slower on the suit',
        'blocks.help.twinkle': 'flicker speed',
        'blocks.help.centre': 'how much brighter the middle is',
        'blocks.help.keep': 'how much of the last frame stays',
        'blocks.help.zoom': 'above 1 the trails run outward',
        'blocks.help.twist': 'how much they turn each frame',
        'blocks.help.image': 'the picture file, picked under This animation',
        'blocks.help.dot': '0..1 how bright the dot is',

        // ---- what a number can follow
        'blocks.param.size': 'Size',
        'blocks.param.bright': 'Brightness',
        'blocks.param.turn': 'Angle',
        'blocks.param.away': 'Away from the middle',
        'blocks.param.orbit': 'Ring of copies',
        'blocks.param.thickness': 'Line width',
        'blocks.param.radius': 'Ring size',
        'blocks.what.size': 'size',
        'blocks.what.bright': 'brightness',
        'blocks.what.turn': 'turn',
        'blocks.what.away': 'distance',
        'blocks.what.orbit': 'ring turn',
        'blocks.what.thickness': 'line width',
        'blocks.what.radius': 'ring size',
        'blocks.follow.bass': 'extra {what} from the low sounds',
        'blocks.follow.mids': 'extra {what} from the middle sounds',
        'blocks.follow.highs': 'extra {what} from the high sounds',
        'blocks.follow.level': 'extra {what} from all the sound',
        'blocks.follow.beat': 'extra {what} on every beat',
        'blocks.follow.boop': 'extra {what} while booped',
        'blocks.follow.kick': 'extra {what} right when booped',
        'blocks.follow.sway': 'how far the {what} sways',
        'blocks.follow.swaySpeed': 'sways per second',
        'blocks.follow.spin': 'turns per second',

        // ---- the comment lines the tool writes above its own code
        'blocks.c.shapeLine': 'p is this spot seen from the shape. d is how far its line is, below 0 means on it',
        'blocks.c.shapeBorder': 'p is this spot seen from the shape. d is how far its border is, below 0 means inside',
        'blocks.c.copyLine': 'd is how far the nearest line is, below 0 means on it',
        'blocks.c.copyBorder': 'd is how far the nearest border is, below 0 means inside',
        'blocks.c.copies': 'p is this spot seen from a copy. The two nearest ones are all it takes',
        'blocks.c.rainbow': 'a rainbow around the middle that slowly turns',
        'blocks.c.hexRing': 'ring is how big the hexagon through this spot is',
        'blocks.c.rings': 'd is how far the nearest ring is, dim fades them toward the edge',
        'blocks.c.shock': 'a ring that grows from the moment of the boop. bt is the seconds since then',
        'blocks.c.shockFlash': 'a ring that grows from the moment of the boop, and a flash. bt is the seconds since then',
        'blocks.c.hexCell': 'h.xy is the middle of the cell this spot is in, h.z how far its border is',
        'blocks.c.hexTwinkle': 'every cell goes up and down at its own moment, amount says how many light up',
        'blocks.c.hexWave': 'a wave runs out from the middle, amount says how many cells it lights',
        'blocks.c.hexSound': 'low sounds light the middle and high ones the edge, amount says how easily',
        'blocks.c.hexNothing': 'tick the cell borders or the whole cells to see the honeycomb',
        'blocks.c.sweep': 'p turns with the beam, which points up in it. d is how far the beam is',
        'blocks.c.sweepTail': 'behind is 0 at the beam and grows around, so the light fades behind it',
        'blocks.c.bars': 'm is 1 on a bar and 0 beside it. The bars grow with the sound, low sounds at the top',
        'blocks.c.sparks': 'm is the light of all the sparks at this spot',
        'blocks.c.backdrop': 'a soft light that is brighter in the middle',
        'blocks.c.pic': 'pic is the colour of the picture at this spot, pic.a is 0 outside of it',
        'blocks.c.picTint': 'pic is the picture at this spot, m how bright it is there. That gets painted in the colour',
        'blocks.c.trailsOld': 'old is what the last frame showed here, a bit zoomed and turned',
        'blocks.c.trailsKeep': 'a part of it stays. The small minus lets it fade all the way to black',
        'blocks.c.code': 'a dot in the middle, make it your own. The (i) at the top right lists words to use',

        // ---- the note behind a layer's name
        'blocks.noun.circle': 'circle',
        'blocks.noun.circle.many': 'circles',
        'blocks.noun.hexagon': 'hexagon',
        'blocks.noun.hexagon.many': 'hexagons',
        'blocks.noun.triangle': 'triangle',
        'blocks.noun.triangle.many': 'triangles',
        'blocks.noun.square': 'square',
        'blocks.noun.square.many': 'squares',
        'blocks.noun.star': 'star',
        'blocks.noun.star.many': 'stars',
        'blocks.noun.heart': 'heart',
        'blocks.noun.heart.many': 'hearts',
        'blocks.noun.bar': 'bar',
        'blocks.noun.bar.many': 'bars',
        'blocks.noun.arc': 'part of a circle',
        'blocks.noun.arc.many': 'parts of a circle',
        'blocks.note.outline': '{noun} outline',
        'blocks.note.outline.many': '{noun} outlines around the middle',
        'blocks.note.filled': 'filled {noun}',
        'blocks.note.filled.many': 'filled {nouns} around the middle',
        'blocks.note.plain': '{noun}',
        'blocks.note.plain.many': '{nouns} around the middle',
        'blocks.note.rainbow': 'rainbow {what}',
        'blocks.note.cut': '{what}, cut out of what is below',
        'blocks.note.rings.out': 'rings that travel out',
        'blocks.note.rings.in': 'rings that travel in',
        'blocks.note.rings.hexOut': 'hexagon rings that travel out',
        'blocks.note.rings.hexIn': 'hexagon rings that travel in',
        'blocks.note.shockwave': 'ring that runs to the edge on every boop',
        'blocks.note.shockwave.flash': 'ring and a flash on every boop',
        'blocks.note.shockwave.hex': 'hexagon ring that runs to the edge on every boop',
        'blocks.note.shockwave.hexFlash': 'hexagon ring and a flash on every boop',
        'blocks.note.hexgrid.lines': 'honeycomb lines',
        'blocks.note.hexgrid.twinkle': 'honeycomb that twinkles',
        'blocks.note.hexgrid.wave': 'honeycomb that lights up in waves',
        'blocks.note.hexgrid.sound': 'honeycomb that lights up with the sound',
        'blocks.note.hexgrid.nothing': 'honeycomb with nothing ticked',
        'blocks.note.sweep': 'radar beam that turns',
        'blocks.note.spectrum': 'ring of bars that follow the music',
        'blocks.note.sparks': 'sparks that drift out from the middle',
        'blocks.note.backdrop': 'soft light behind everything',
        'blocks.note.picture': 'image from assets/images',
        'blocks.note.picture.tint': 'image painted in one colour',
        'blocks.note.trails': 'trails of the last frames',
        'blocks.note.code': 'anything you like',
        'blocks.note.that': '{what} that {does}',
        'blocks.note.and': '{a} and {b}',
        'blocks.note.comma': '{a}, {b}',
        'blocks.note.follows': 'follows {list}',
        'blocks.note.follows.many': 'follow {list}',
        'blocks.note.sound.bass': 'the low sounds',
        'blocks.note.sound.mids': 'the middle sounds',
        'blocks.note.sound.highs': 'the high sounds',
        'blocks.note.sound.level': 'the sound',
        'blocks.note.sound.beat': 'the beat',
        'blocks.note.boop': 'reacts to boops',
        'blocks.note.boop.many': 'react to boops',
        'blocks.note.sway': 'sways',
        'blocks.note.sway.many': 'sway',
        'blocks.note.spin': 'keeps turning',
        'blocks.note.spin.many': 'keep turning',

        // ---- why a name can't be the suit slider of a knob
        'blocks.name.empty': 'A suit slider needs a name',
        'blocks.name.shape': 'Use letters and digits only, starting with a letter',
        'blocks.name.engine': 'The suit already uses the name {name} for something else',
        'blocks.name.sum': 'A name can not end in Phase or Cycles, the suit keeps those for its own sums',
        'blocks.name.glsl': 'The name {name} already means something in shader code',
        'blocks.name.tool': 'The shader maker already uses the name {name} in the code it writes'
    });

    var blocks = SM.blocks = {};

    var TYPES = ['float', 'int', 'bool', 'vec2', 'vec3'];
    var DRIVER_IDS = Object.keys(kit.drivers);
    var SOUND_DRIVERS = ['bass', 'mids', 'highs', 'level', 'beat'];
    var PLAIN_DRIVERS = DRIVER_IDS.filter(function (id) { return !kit.drivers[id].angleOnly; });
    var ANGLE_DRIVERS = DRIVER_IDS.slice();
    var MAIN_COLOUR = [0.0, 0.35, 1.0];
    // how far past its shape the dot of an angle handle sits, in uv units
    var HANDLE_PAD = 0.07;

    function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
    function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

    // ---- literals: how a knob value is written in the file
    var F = '-?\\d+\\.\\d*';
    var LITERAL = {
        'float': F,
        'int': '-?\\d+',
        'bool': 'true|false',
        'vec2': 'vec2\\(\\s*' + F + '\\s*,\\s*' + F + '\\s*\\)',
        'vec3': 'vec3\\(\\s*' + F + '\\s*,\\s*' + F + '\\s*,\\s*' + F + '\\s*\\)'
    };
    var LITERAL_RE = {};
    TYPES.forEach(function (t) { LITERAL_RE[t] = new RegExp('^(?:' + LITERAL[t] + ')$'); });
    var KNOB_LINE_RE = new RegExp('^\\s*const\\s+(float|int|bool|vec2|vec3)\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(' +
        TYPES.map(function (t) { return LITERAL[t]; }).join('|') + ')\\s*;\\s*(?:\\/\\/\\s?(.*))?$');

    // true when text is how a value of this type is written in a knob line
    blocks.isLiteral = function (type, text) {
        return own(LITERAL_RE, type) && typeof text === 'string' && LITERAL_RE[type].test(text);
    };

    // One line of a block -> {type, name, literal, help} when it is a knob line, else null.
    blocks.parseKnobLine = function (line) {
        var m = KNOB_LINE_RE.exec(String(line));
        if (!m || !LITERAL_RE[m[1]].test(m[3])) { return null; }
        return { type: m[1], name: m[2], literal: m[3], help: m[4] === undefined ? '' : m[4].trim() };
    };

    // A number the file can hold. Past a billion a number would be written
    // with an exponent, or as the word Infinity, and the tool could not read
    // its own knob line back. So it stops there.
    var BIGGEST = 1e9;
    function tame(x) {
        x = Number(x) || 0;
        return x > BIGGEST ? BIGGEST : (x < -BIGGEST ? -BIGGEST : x);
    }

    // A value (number, bool or array of numbers) as the text the file holds.
    blocks.formatValue = function (type, value) {
        if (type === 'int') { return String(Math.round(tame(value))); }
        if (type === 'bool') { return value ? 'true' : 'false'; }
        if (type === 'vec2' || type === 'vec3') {
            var n = type === 'vec2' ? 2 : 3;
            var v = [];
            for (var i = 0; i < n; i++) { v.push(tame(Array.isArray(value) ? value[i] : value)); }
            return util.fmtVec(v);
        }
        return util.fmt(tame(value));
    };

    // The text of a literal back to a number, a bool or an array of numbers. null when it is not one.
    blocks.parseValue = function (type, text) {
        if (!blocks.isLiteral(type, text)) { return null; }
        if (type === 'bool') { return text === 'true'; }
        if (type === 'float' || type === 'int') { return Number(text); }
        return text.slice(5, -1).split(',').map(function (s) { return Number(s.trim()); });
    };

    // ---- names the suit slider of a knob can't have
    var GLSL_WORDS = ('const uniform layout centroid flat smooth break continue do for while switch case default if else in out ' +
        'inout float int void bool true false invariant discard return mat2 mat3 mat4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 ' +
        'mat4x2 mat4x3 mat4x4 vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 uint uvec2 uvec3 uvec4 lowp mediump highp ' +
        'precision sampler2D sampler3D samplerCube sampler2DShadow samplerCubeShadow sampler2DArray sampler2DArrayShadow ' +
        'isampler2D isampler3D isamplerCube isampler2DArray usampler2D usampler3D usamplerCube usampler2DArray struct ' +
        'attribute varying coherent volatile restrict readonly writeonly resource noperspective patch sample subroutine common ' +
        'partition active asm class union enum typedef template this goto inline noinline public static extern external ' +
        'interface long short double half fixed unsigned superp input output hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 ' +
        'fvec4 sampler3DRect filter sizeof cast namespace using ' +
        'radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp log exp2 log2 sqrt inversesqrt ' +
        'abs sign floor trunc round roundEven ceil fract mod modf min max clamp mix step smoothstep isnan isinf ' +
        'floatBitsToInt floatBitsToUint intBitsToFloat uintBitsToFloat packSnorm2x16 unpackSnorm2x16 packUnorm2x16 ' +
        'unpackUnorm2x16 packHalf2x16 unpackHalf2x16 length distance dot cross normalize faceforward reflect refract ' +
        'matrixCompMult outerProduct transpose determinant inverse lessThan lessThanEqual greaterThan greaterThanEqual equal ' +
        'notEqual any all not textureSize texture textureProj textureLod textureOffset texelFetch texelFetchOffset ' +
        'textureProjOffset textureLodOffset textureProjLod textureProjLodOffset textureGrad textureGradOffset ' +
        'textureProjGrad textureProjGradOffset dFdx dFdy fwidth main').split(' ');
    // the names of main() and the ones the tool's own lines declare
    var TOOL_WORDS = ['TAU', 'res', 'uv', 'r', 'aa', 'col', 'p', 'd', 'c', 'h', 'q', 'm', 's', 'i', 'ring', 'dim', 'edge', 'wave',
        'lit', 'behind', 'beam', 'pic', 'old'];

    // null when a knob can be bound to a suit slider of this name, else why not
    // as {code, message}. Codes: empty, shape, engine, sum, glsl, tool.
    blocks.bindNameProblem = function (name) {
        function problem(code) { return { code: code, message: SM.t('blocks.name.' + code, { name: String(name) }) }; }
        if (typeof name !== 'string' || !name) { return problem('empty'); }
        if (!util.isIdent(name)) { return problem('shape'); }
        if (SM.engine.reservedNames.indexOf(name) >= 0 || own(SM.engine.builtins, name) ||
            SM.engine.shadertoyNames.indexOf(name) >= 0 || /^iChannel\d+$/.test(name)) { return problem('engine'); }
        if (/(Phase|Cycles)$/.test(name)) { return problem('sum'); }
        if (GLSL_WORDS.indexOf(name) >= 0 || /^gl[A-Z]/.test(name)) { return problem('glsl'); }
        if (TOOL_WORDS.indexOf(name) >= 0 || own(kit.functions, name) || own(kit.signals, name)) { return problem('tool'); }
        return null;
    };

    // ---- small text helpers for the code the tool writes

    // true when an expression is a sum at its top level, so it needs brackets inside a product
    function isSum(expr) {
        var depth = 0;
        for (var i = 0; i < expr.length; i++) {
            var ch = expr.charAt(i);
            if (ch === '(') { depth++; }
            else if (ch === ')') { depth--; }
            else if (depth === 0 && (ch === '+' || ch === '-') && expr.charAt(i - 1) === ' ' && expr.charAt(i + 1) === ' ') { return true; }
        }
        return false;
    }
    function paren(expr) { return isSum(expr) ? '(' + expr + ')' : expr; }

    function pad(text, column) {
        while (text.length < column) { text += ' '; }
        return text;
    }

    function isComment(line) { return /^\s*\/\//.test(line); }

    // ---- the pieces a kind is made of

    // A knob as the catalogue holds it. o: {label, help, handle, rate, when}.
    // label and help name a string, or are a function of the flags that does.
    function knob(name, type, def, min, max, step, o) {
        o = o || {};
        return {
            name: name, type: type, def: def, min: min, max: max, step: step,
            label: o.label || name, help: o.help || name,
            handle: o.handle, rate: !!o.rate, when: o.when
        };
    }

    // A number that can follow drivers. amount is what a new follow adds, span how far its slider goes.
    function param(id, drivers, amount, span, step) {
        return { id: id, drivers: drivers, amount: amount, span: span, step: step };
    }

    var FLAG_GROUP = { filled: 'style', outline: 'style', over: 'blend', cut: 'blend', twinkle: 'drive', wave: 'drive', sound: 'drive' };
    // a group that needs a choice always has one of its flags ticked
    var GROUPS = { style: { required: true }, blend: { required: false }, drive: { required: true } };

    function flagsOf(ids, on) {
        return ids.map(function (id) {
            return { id: id, group: FLAG_GROUP[id], on: on.indexOf(id) >= 0 };
        });
    }

    function notRainbowOrCut(f) { return !f.rainbow && !f.cut; }
    function notCut(f) { return !f.cut; }
    function hasGlow(f) { return !!f.glow; }

    function COLOUR(when) { return knob('colour', 'vec3', MAIN_COLOUR, 0.0, 1.0, 0.01, { when: when }); }
    function BRIGHT(def) { return knob('bright', 'float', def, 0.0, 3.0, 0.05); }
    function GLOW_SIZE(def) { return knob('glowSize', 'float', def, 0.005, 0.3, 0.005, { when: hasGlow }); }
    function THICKNESS(def, when) { return knob('thickness', 'float', def, 0.002, 0.2, 0.001, { when: when }); }
    function TURN() { return knob('turn', 'float', 0.0, 0.0, 1.0, 0.005, { handle: 'angle' }); }
    function AT(when) { return knob('at', 'vec2', [0.0, 0.0], -0.5, 0.5, 0.005, { handle: 'move', when: when }); }

    var BRIGHT_PARAM = function () { return param('bright', PLAIN_DRIVERS, 0.8, 3.0, 0.05); };

    // A handle: a dot a person drags on the pretend suit to set a knob.
    // origin is the vec2 knob it is measured from, or undefined for the middle
    // of the screen. See blocks.handlePoint for the rest.
    function handle(type, knobName, o) {
        o = o || {};
        return {
            type: type, knob: knobName, origin: o.origin, copy: !!o.copy, dir: o.dir || [0, 1],
            also: o.also, reach: o.reach
        };
    }

    // ---- the kinds
    var KINDS = {};

    function addKind(def) {
        def.flags = def.flags || [];
        def.params = def.params || [];
        def.defs = def.defs || [];
        def.binds = def.binds || {};
        KINDS[def.id] = def;
    }

    // -- family: shape. o: {size, style, turn, dir, own, sd(x, size), sizeTwice}
    //    dir is where the dot of the size handle sits, seen from the centre
    function shape(id, o) {
        var hasStyle = o.style !== null;
        var hasTurn = o.turn !== false;
        function isAround(f) { return !!f.around; }
        var defs = [
            AT(function (f) { return !f.around; }),
            knob('count', 'int', 6, 2, 24, 1, { when: isAround }),
            knob('away', 'float', 0.25, 0.0, 0.5, 0.005, { when: isAround, handle: 'distance' }),
            knob('orbit', 'float', 0.0, 0.0, 1.0, 0.005, { when: isAround }),
            knob('size', 'float', o.size, 0.01, 0.6, 0.005, { help: 'size.' + id, handle: 'radius' })
        ].concat(o.own || []);
        defs.push(THICKNESS(0.025, hasStyle ? function (f) { return !!f.outline; } : undefined));
        defs.push(GLOW_SIZE(0.04));
        defs.push(BRIGHT(1.0));
        if (hasTurn) { defs.push(TURN()); }
        defs.push(COLOUR(notRainbowOrCut));

        var params = [param('size', PLAIN_DRIVERS, 0.08, 0.5, 0.005), BRIGHT_PARAM()];
        if (hasTurn) { params.push(param('turn', ANGLE_DRIVERS, 0.05, 1.0, 0.005)); }
        params.push(param('away', PLAIN_DRIVERS, 0.08, 0.5, 0.005));
        params.push(param('orbit', ANGLE_DRIVERS, 0.05, 1.0, 0.005));

        var flagIds = (hasStyle ? ['filled', 'outline'] : []).concat(['glow', 'around', 'rainbow', 'over', 'cut']);

        addKind({
            id: id,
            family: 'shape',
            flags: flagsOf(flagIds, (hasStyle ? [o.style] : []).concat(['glow'])),
            params: params,
            defs: defs,
            binds: { colour: 'mainColor' },
            emit: function (x) {
                var lines = [];
                var hollow = !hasStyle || x.has('outline');
                var many = x.has('around');
                x.say(lines, (many ? 'copy' : 'shape') + (hollow ? 'Line' : 'Border'));
                var size = x.E('size');
                if (o.sizeTwice && isSum(size)) {
                    lines.push('float s = ' + size + ';');
                    size = 's';
                }
                var sd = o.sd(x, size);
                if (hasStyle && hollow) { sd = 'outline(' + sd + ', ' + x.E('thickness') + ')'; }
                if (many) {
                    // With the nearest copy alone, a big one gets cut where its slice of the ring ends
                    lines.push('float d = 10.0;');
                    x.say(lines, 'copies');
                    lines.push('for (int i = 0; i < 2; i++) {');
                    lines.push('    vec2 p = around(rot2D(uv, TAU * ' + x.P('orbit') + '), ' + x.E('count') + ', i) - vec2(0.0, ' +
                        x.E('away') + ');');
                    if (hasTurn) { lines.push('    p = rot2D(p, TAU * ' + x.P('turn') + ');'); }
                    lines.push('    d = min(d, ' + sd + ');');
                    lines.push('}');
                } else {
                    lines.push('vec2 p = ' + (hasTurn ? 'rot2D(uv - ' + x.E('at') + ', TAU * ' + x.P('turn') + ')' : 'uv - ' + x.E('at')) + ';');
                    lines.push('float d = ' + sd + ';');
                }
                x.blend(lines, 'fill(d, aa)' + (x.has('glow') ? ' + 0.6 * glow(d, ' + x.E('glowSize') + ')' : ''), !x.has('glow'));
                return lines;
            },
            handles: function (f) {
                var onCopy = !!f.around;
                var from = onCopy ? undefined : 'at';
                var list = [onCopy ? handle('distance', 'away', { also: 'orbit' }) : handle('move', 'at')];
                list.push(handle('radius', 'size', { origin: from, copy: onCopy, dir: o.dir }));
                if (hasTurn) { list.push(handle('angle', 'turn', { origin: from, copy: onCopy, dir: o.dir, reach: ['size'] })); }
                return list;
            },
            describe: function (f) {
                var style = !hasStyle ? 'plain' : (f.outline ? 'outline' : 'filled');
                var what = SM.t('blocks.note.' + style + (f.around ? '.many' : ''), {
                    noun: SM.t('blocks.noun.' + id), nouns: SM.t('blocks.noun.' + id + '.many')
                });
                if (f.rainbow && !f.cut) { what = SM.t('blocks.note.rainbow', { what: what }); }
                return { what: what, many: !!f.around, that: false };
            }
        });
    }

    shape('circle', {
        size: 0.2, style: 'outline', turn: false, dir: [1, 0],
        sd: function (x, size) { return 'length(p) - ' + paren(size); }
    });
    shape('hexagon', {
        size: 0.2, style: 'outline', dir: [0, 1],
        sd: function (x, size) { return 'sdHexagon(p, ' + size + ')'; }
    });
    shape('triangle', {
        size: 0.15, style: 'outline', dir: [0, -1],
        sd: function (x, size) { return 'sdTriangle(p, ' + size + ')'; }
    });
    shape('square', {
        size: 0.15, style: 'outline', dir: [1, 0], sizeTwice: true,
        own: [knob('corner', 'float', 0.0, 0.0, 1.0, 0.01)],
        sd: function (x, size) { return 'sdBox(p, vec2(' + size + '), ' + x.E('corner') + ' * ' + size + ')'; }
    });
    shape('star', {
        size: 0.22, style: 'filled', dir: [0, 1],
        own: [knob('points', 'int', 5, 2, 12, 1), knob('inner', 'float', 0.45, 0.1, 0.95, 0.01, { label: 'dents', help: 'dents' })],
        sd: function (x, size) { return 'sdStar(p, ' + size + ', ' + x.E('points') + ', ' + x.E('inner') + ')'; }
    });
    shape('heart', {
        size: 0.18, style: 'filled', dir: [0, -1],
        sd: function (x, size) { return 'sdHeart(p, ' + size + ')'; }
    });
    shape('bar', {
        size: 0.25, style: 'filled', dir: [1, 0],
        own: [knob('width', 'float', 0.03, 0.005, 0.3, 0.005)],
        sd: function (x, size) { return 'sdBar(p, ' + size + ', ' + x.E('width') + ')'; }
    });
    shape('arc', {
        size: 0.3, style: null, dir: [0, 1],
        own: [knob('opening', 'float', 0.25, 0.02, 1.0, 0.01)],
        sd: function (x, size) { return 'sdArc(p, ' + size + ', ' + x.E('opening') + ', ' + x.E('thickness') + ')'; }
    });

    // -- family: pattern
    addKind({
        id: 'rings',
        family: 'pattern',
        flags: flagsOf(['hex', 'inward', 'glow', 'rainbow', 'over', 'cut'], ['glow']),
        params: [BRIGHT_PARAM(), param('thickness', PLAIN_DRIVERS, 0.02, 0.2, 0.001)],
        defs: [
            knob('spacing', 'float', 0.12, 0.03, 0.5, 0.005),
            knob('speed', 'float', 0.15, 0.0, 1.5, 0.01, { rate: true, help: 'speed.rings' }),
            THICKNESS(0.012),
            knob('fade', 'float', 0.6, 0.0, 1.0, 0.01),
            GLOW_SIZE(0.02),
            BRIGHT(0.8),
            COLOUR(notRainbowOrCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            var ring = 'r';
            if (x.has('hex')) {
                x.say(lines, 'hexRing');
                lines.push('vec2 q = abs(uv);');
                lines.push('float ring = max(q.y, 0.8660254 * q.x + 0.5 * q.y);');
                ring = 'ring';
            }
            x.say(lines, 'rings');
            lines.push('float d = outline(mod(' + ring + (x.has('inward') ? ' + ' : ' - ') + x.E('speed') + ', ' + x.E('spacing') +
                ') - 0.5 * ' + x.E('spacing') + ', ' + x.E('thickness') + ');');
            lines.push('float dim = 1.0 - ' + x.E('fade') + ' * 2.0 * ' + ring + ';');
            x.blend(lines, 'dim * ' + (x.has('glow') ? '(fill(d, aa) + 0.6 * glow(d, ' + x.E('glowSize') + '))' : 'fill(d, aa)'),
                !x.has('glow'));
            return lines;
        },
        describe: function (f) {
            var what = SM.t('blocks.note.rings.' + (f.hex ? (f.inward ? 'hexIn' : 'hexOut') : (f.inward ? 'in' : 'out')));
            if (f.rainbow && !f.cut) { what = SM.t('blocks.note.rainbow', { what: what }); }
            return { what: what, many: true, that: true };
        }
    });

    addKind({
        id: 'shockwave',
        family: 'pattern',
        flags: flagsOf(['hex', 'flash', 'rainbow', 'over', 'cut'], []),
        defs: [
            knob('speed', 'float', 0.8, 0.1, 3.0, 0.05, { help: 'speed.shockwave' }),
            THICKNESS(0.02),
            knob('flash', 'float', 0.35, 0.0, 1.5, 0.05, { when: function (f) { return !!f.flash; } }),
            BRIGHT(1.0),
            COLOUR(notRainbowOrCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            var reach = paren(x.E('speed')) + ' * bt';
            x.say(lines, x.has('flash') ? 'shockFlash' : 'shock');
            lines.push('float d = outline(' + (x.has('hex') ? 'sdHexagon(uv, ' + reach + ')' : 'r - ' + reach) + ', ' +
                x.E('thickness') + ');');
            x.blend(lines, x.has('flash') ? 'fill(d, aa) + ' + x.E('flash') + ' * exp(-6.0 * bt)' : 'fill(d, aa)', !x.has('flash'));
            return lines;
        },
        describe: function (f) {
            var what = SM.t('blocks.note.shockwave' + (f.hex ? (f.flash ? '.hexFlash' : '.hex') : (f.flash ? '.flash' : '')));
            if (f.rainbow && !f.cut) { what = SM.t('blocks.note.rainbow', { what: what }); }
            return { what: what, many: false, that: true };
        }
    });

    addKind({
        id: 'hexgrid',
        family: 'pattern',
        flags: flagsOf(['lines', 'cells', 'twinkle', 'wave', 'sound', 'over', 'cut'], ['lines', 'cells', 'twinkle']),
        params: [BRIGHT_PARAM()],
        defs: [
            knob('cells', 'float', 9.0, 3.0, 30.0, 0.5),
            knob('line', 'float', 0.06, 0.01, 0.4, 0.01),
            knob('speed', 'float', 0.5, 0.0, 3.0, 0.05, {
                rate: true, when: function (f) { return !!f.cells && !f.sound; },
                help: function (f) { return f.wave ? 'speed.wave' : 'speed.twinkle'; }
            }),
            knob('amount', 'float', 0.5, 0.0, 1.0, 0.01, { when: function (f) { return !!f.cells; }, label: 'lit', help: 'lit' }),
            BRIGHT(0.8),
            COLOUR(notCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            var edges = x.has('lines'), cells = x.has('cells');
            if (!edges && !cells) {
                x.say(lines, 'hexNothing');
                return lines;
            }
            x.say(lines, 'hexCell');
            lines.push('vec3 h = hexCell(uv * ' + x.E('cells') + ');');
            lines.push('float edge = fill(h.z - 0.5 * ' + x.E('line') + ', aa * ' + x.E('cells') + ');');
            if (cells) {
                var far = 'length(h.xy) / ' + x.E('cells');
                if (x.has('sound')) {
                    x.say(lines, 'hexSound');
                    lines.push('float wave = texture(iChannel0, vec2(0.14 + 1.7 * ' + far + ', 0.25)).r * audioReact;');
                } else if (x.has('wave')) {
                    x.say(lines, 'hexWave');
                    lines.push('float wave = abs(fract(4.0 * ' + far + ' - ' + x.E('speed') + ') * 2.0 - 1.0);');
                } else {
                    x.say(lines, 'hexTwinkle');
                    lines.push('float wave = abs(fract(hash21(h.xy) + ' + x.E('speed') + ') * 2.0 - 1.0);');
                }
                lines.push('float lit = clamp((wave + ' + x.E('amount') + ' - 1.0) * 4.0, 0.0, 1.0) * (1.0 - edge);');
            }
            x.blend(lines, edges && cells ? 'edge + 0.6 * lit' : (edges ? 'edge' : 'lit'), true);
            return lines;
        },
        describe: function (f) {
            var key = !f.cells ? (f.lines ? 'lines' : 'nothing') : (f.sound ? 'sound' : (f.wave ? 'wave' : 'twinkle'));
            return { what: SM.t('blocks.note.hexgrid.' + key), many: key === 'lines', that: f.cells };
        }
    });

    addKind({
        id: 'sweep',
        family: 'pattern',
        flags: flagsOf(['glow', 'over', 'cut'], ['glow']),
        params: [BRIGHT_PARAM()],
        defs: [
            knob('turnSpeed', 'float', 0.25, -2.0, 2.0, 0.01, { rate: true }),
            knob('tail', 'float', 0.35, 0.02, 1.0, 0.01),
            knob('inner', 'float', 0.05, 0.0, 0.5, 0.005, { handle: 'radius' }),
            knob('outer', 'float', 0.48, 0.05, 0.6, 0.005, { handle: 'radius' }),
            GLOW_SIZE(0.02),
            BRIGHT(0.9),
            COLOUR(notCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            x.say(lines, 'sweep');
            lines.push('vec2 p = rot2D(uv, TAU * ' + x.E('turnSpeed') + ');');
            lines.push('float d = length(vec2(p.x, p.y - clamp(p.y, ' + x.E('inner') + ', ' + x.E('outer') + ')));');
            x.say(lines, 'sweepTail');
            lines.push('float behind = fract(atan(' + x.raw('turnSpeed') + ' < 0.0 ? -p.x : p.x, p.y) / TAU);');
            lines.push('float beam = exp(-4.0 * behind / ' + x.E('tail') + ') * fill(max(' + x.E('inner') + ' - r, r - ' +
                x.E('outer') + '), aa);');
            x.blend(lines, 'max(beam, fill(d - aa, aa))' + (x.has('glow') ? ' + 0.6 * glow(d, ' + x.E('glowSize') + ')' : ''),
                !x.has('glow'));
            return lines;
        },
        handles: function () {
            return [handle('radius', 'inner'), handle('radius', 'outer')];
        },
        describe: function () { return { what: SM.t('blocks.note.sweep'), many: false, that: true }; }
    });

    addKind({
        id: 'spectrum',
        family: 'pattern',
        flags: flagsOf(['mirror', 'rainbow', 'over', 'cut'], ['mirror']),
        params: [param('radius', PLAIN_DRIVERS, 0.05, 0.5, 0.005), BRIGHT_PARAM(), param('turn', ANGLE_DRIVERS, 0.05, 1.0, 0.005)],
        defs: [
            knob('bars', 'int', 48, 8, 128, 1),
            knob('radius', 'float', 0.22, 0.05, 0.45, 0.005, { handle: 'radius' }),
            knob('height', 'float', 0.2, 0.02, 0.4, 0.005),
            knob('gap', 'float', 0.35, 0.0, 0.9, 0.01),
            BRIGHT(1.0),
            TURN(),
            COLOUR(notRainbowOrCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            x.say(lines, 'bars');
            lines.push('vec2 p = rot2D(uv, TAU * ' + x.P('turn') + ');');
            lines.push('float m = soundBars(p, ' + x.E('bars') + ', ' + x.E('radius') + ', ' + paren(x.E('height')) +
                ' * audioReact, ' + x.E('gap') + ', ' + (x.has('mirror') ? 'true' : 'false') + ', aa);');
            x.blend(lines, 'm', true);
            return lines;
        },
        handles: function () {
            return [handle('radius', 'radius'), handle('angle', 'turn', { reach: ['radius', 'height'] })];
        },
        describe: function (f) {
            var what = SM.t('blocks.note.spectrum');
            if (f.rainbow && !f.cut) { what = SM.t('blocks.note.rainbow', { what: what }); }
            return { what: what, many: true, that: true };
        }
    });

    addKind({
        id: 'sparks',
        family: 'pattern',
        flags: flagsOf(['rainbow', 'over', 'cut'], []),
        params: [BRIGHT_PARAM()],
        defs: [
            knob('amount', 'int', 40, 5, 200, 1),
            knob('size', 'float', 0.012, 0.003, 0.05, 0.001, { help: 'size.sparks' }),
            knob('speed', 'float', 0.08, 0.0, 0.6, 0.01, { rate: true, help: 'speed.sparks' }),
            knob('twinkle', 'float', 1.5, 0.0, 6.0, 0.1, { rate: true }),
            BRIGHT(1.0),
            COLOUR(notRainbowOrCut)
        ],
        binds: { colour: 'mainColor' },
        emit: function (x) {
            var lines = [];
            x.say(lines, 'sparks');
            lines.push('float m = sparks(uv, ' + x.E('amount') + ', ' + x.E('size') + ', ' + x.E('speed') + ', ' + x.E('twinkle') + ');');
            x.blend(lines, 'm', false);
            return lines;
        },
        describe: function (f) {
            var what = SM.t('blocks.note.sparks');
            if (f.rainbow && !f.cut) { what = SM.t('blocks.note.rainbow', { what: what }); }
            return { what: what, many: true, that: true };
        }
    });

    addKind({
        id: 'backdrop',
        family: 'pattern',
        params: [BRIGHT_PARAM()],
        defs: [
            knob('colour', 'vec3', [0.02, 0.05, 0.12], 0.0, 1.0, 0.01),
            knob('centre', 'float', 0.6, 0.0, 2.0, 0.05),
            BRIGHT(1.0)
        ],
        emit: function (x) {
            var lines = [];
            x.say(lines, 'backdrop');
            lines.push('col += ' + x.E('colour') + ' * ' + x.P('bright') + ' * (1.0 + ' + x.E('centre') +
                ' * (1.0 - smoothstep(0.0, 0.5, r)));');
            return lines;
        },
        describe: function () { return { what: SM.t('blocks.note.backdrop'), many: false, that: false }; }
    });

    addKind({
        id: 'picture',
        family: 'pattern',
        flags: flagsOf(['tint', 'over', 'cut'], ['over']),
        params: [param('size', PLAIN_DRIVERS, 0.08, 0.5, 0.005), BRIGHT_PARAM(), param('turn', ANGLE_DRIVERS, 0.05, 1.0, 0.005)],
        defs: [
            // not a number: the sampler the picture comes from. It is always bound.
            knob('image', 'sampler2D', 'uPicture', undefined, undefined, undefined),
            AT(),
            knob('size', 'float', 0.25, 0.02, 0.6, 0.005, { help: 'size.picture', handle: 'radius' }),
            TURN(),
            BRIGHT(1.0),
            COLOUR(function (f) { return !!f.tint && !f.cut; })
        ],
        binds: { image: 'uPicture' },
        // what blocks.setFlag binds when a flag is first ticked
        flagBinds: { tint: { colour: 'mainColor' } },
        emit: function (x) {
            var lines = [];
            x.say(lines, x.has('tint') ? 'picTint' : 'pic');
            lines.push('vec2 p = rot2D(uv - ' + x.E('at') + ', TAU * ' + x.P('turn') + ');');
            lines.push('vec4 pic = picture(' + x.E('image') + ', p, ' + x.E('size') + ');');
            if (x.has('tint')) {
                lines.push('float m = dot(pic.rgb, vec3(0.299, 0.587, 0.114)) * pic.a;');
                x.blend(lines, 'm', true);
            } else {
                x.blend(lines, 'pic.a', true, 'pic.rgb');
            }
            return lines;
        },
        handles: function () {
            return [handle('move', 'at'), handle('radius', 'size', { origin: 'at' }),
                handle('angle', 'turn', { origin: 'at', reach: ['size'] })];
        },
        describe: function (f) {
            return { what: SM.t(f.tint && !f.cut ? 'blocks.note.picture.tint' : 'blocks.note.picture'), many: false, that: false };
        }
    });

    // -- family: effect
    addKind({
        id: 'trails',
        family: 'effect',
        defs: [
            knob('keep', 'float', 0.9, 0.0, 0.99, 0.01),
            knob('zoom', 'float', 1.02, 0.9, 1.1, 0.005),
            knob('twist', 'float', 0.0, -0.05, 0.05, 0.001)
        ],
        emit: function (x) {
            var lines = [];
            x.say(lines, 'trailsOld');
            lines.push('vec2 q = rot2D(uv, TAU * ' + x.E('twist') + ') / ' + x.E('zoom') + ';');
            lines.push('vec3 old = texture(prevFrame, clamp(q + 0.5, 0.0, 1.0)).rgb;');
            x.say(lines, 'trailsKeep');
            lines.push('col = max(col, old * ' + x.E('keep') + ' - 0.004);');
            return lines;
        },
        describe: function () { return { what: SM.t('blocks.note.trails'), many: true, that: false }; }
    });

    // -- a blank layer to write in
    addKind({
        id: 'code',
        family: 'code',
        noWords: true,
        defs: [knob('amount', 'float', 0.5, 0.0, 1.0, 0.01, { label: 'dot', help: 'dot' })],
        emit: function (x) {
            var lines = [];
            x.say(lines, 'code');
            lines.push('col += vec3(' + x.E('amount') + ') * fill(r - 0.1, aa);');
            return lines;
        },
        describe: function () { return { what: SM.t('blocks.note.code'), many: false, that: false }; }
    });

    // ---- reading a kind

    function flagMap(spec) {
        var f = {};
        spec.flags.forEach(function (id) { f[id] = true; });
        return f;
    }

    function flagIndex(def, id) {
        for (var i = 0; i < def.flags.length; i++) { if (def.flags[i].id === id) { return i; } }
        return -1;
    }

    function findParam(def, id) {
        for (var i = 0; i < def.params.length; i++) { if (def.params[i].id === id) { return def.params[i]; } }
        return null;
    }

    // the names of the knobs one follow adds
    function followNames(paramId, driver) {
        if (driver === 'sway') { return [paramId + 'Sway', paramId + 'SwaySpeed']; }
        if (driver === 'spin') { return [paramId + 'Speed']; }
        return [paramId + cap(driver)];
    }

    // every knob name a kind can ever have, whatever is ticked, with its GLSL type
    function universe(def) {
        if (def.universe) { return def.universe; }
        var u = {};
        def.defs.forEach(function (k) { u[k.name] = k.type; });
        def.params.forEach(function (p) {
            p.drivers.forEach(function (driver) {
                followNames(p.id, driver).forEach(function (name) { u[name] = 'float'; });
            });
        });
        def.universe = u;
        return u;
    }

    function resolveKey(key, f) { return typeof key === 'function' ? key(f) : key; }

    // The knobs a clean spec has, bound ones included, in print order: the
    // kind's own, then the follow knobs param by param, driver by driver.
    function knobsOf(def, spec) {
        var f = flagMap(spec);
        var list = [];
        var present = {};
        def.defs.forEach(function (k) {
            if (k.when && !k.when(f)) { return; }
            present[k.name] = true;
            list.push({
                name: k.name, type: k.type, def: util.deepClone(k.def), min: k.min, max: k.max, step: k.step,
                label: SM.t('blocks.knob.' + resolveKey(k.label, f)), help: SM.t('blocks.help.' + resolveKey(k.help, f)),
                handle: k.handle, rate: k.rate, param: undefined, driver: undefined
            });
        });
        def.params.forEach(function (p) {
            if (!present[p.id] || !spec.follows[p.id]) { return; }
            var paramLabel = SM.t('blocks.param.' + p.id);
            var what = SM.t('blocks.what.' + p.id);
            spec.follows[p.id].forEach(function (driver) {
                var names = followNames(p.id, driver);
                if (driver === 'spin') {
                    list.push({
                        name: names[0], type: 'float', def: 0.1, min: -2.0, max: 2.0, step: 0.01,
                        label: SM.t('blocks.knob.spinSpeed', { param: paramLabel }), help: SM.t('blocks.follow.spin'),
                        handle: undefined, rate: true, param: p.id, driver: driver
                    });
                    return;
                }
                list.push({
                    name: names[0], type: 'float', def: p.amount, min: -p.span, max: p.span, step: p.step,
                    label: SM.t('blocks.knob.follow', { param: paramLabel, driver: kit.drivers[driver].label }),
                    help: SM.t('blocks.follow.' + driver, { what: what }),
                    handle: undefined, rate: false, param: p.id, driver: driver
                });
                if (driver === 'sway') {
                    list.push({
                        name: names[1], type: 'float', def: 0.5, min: 0.0, max: 4.0, step: 0.05,
                        label: SM.t('blocks.knob.swaySpeed', { param: paramLabel }), help: SM.t('blocks.follow.swaySpeed'),
                        handle: undefined, rate: true, param: p.id, driver: driver
                    });
                }
            });
        });
        return list;
    }

    // A spec in its one true shape: flags, follows and binds in print order,
    // one choice per group, nothing the kind does not know. null for an unknown kind.
    function clean(spec) {
        if (!spec || !own(KINDS, spec.kind)) { return null; }
        var def = KINDS[spec.kind];
        var out = { kind: def.id, flags: [], follows: {}, binds: {}, off: !!spec.off };
        if (def.noWords) { return out; }

        var asked = Array.isArray(spec.flags) ? spec.flags : [];
        var taken = {};
        def.flags.forEach(function (flag) {
            if (asked.indexOf(flag.id) < 0) { return; }
            if (flag.group) {
                if (taken[flag.group]) { return; }
                taken[flag.group] = true;
            }
            out.flags.push(flag.id);
        });
        // a group that needs a choice falls back on its default one
        Object.keys(GROUPS).forEach(function (group) {
            if (!GROUPS[group].required || taken[group]) { return; }
            var members = def.flags.filter(function (flag) { return flag.group === group; });
            if (!members.length) { return; }
            out.flags.push((members.filter(function (flag) { return flag.on; })[0] || members[0]).id);
        });
        out.flags.sort(function (a, b) { return flagIndex(def, a) - flagIndex(def, b); });

        var follows = spec.follows || {};
        def.params.forEach(function (p) {
            var list = Array.isArray(follows[p.id]) ? follows[p.id] : [];
            var kept = DRIVER_IDS.filter(function (driver) { return p.drivers.indexOf(driver) >= 0 && list.indexOf(driver) >= 0; });
            if (kept.length) { out.follows[p.id] = kept; }
        });

        var binds = spec.binds || {};
        var known = universe(def);
        var types = {};
        Object.keys(known).forEach(function (name) {
            var type = known[name];
            var target = own(binds, name) ? binds[name] : undefined;
            // a picture always reads a sampler, so a missing or bad name falls back on the default one
            if (type === 'sampler2D' && blocks.bindNameProblem(target)) { target = def.binds[name]; }
            if (blocks.bindNameProblem(target)) { return; }
            // a standard suit slider keeps its own type, and one suit slider can't be two types at once
            if (own(kit.standardSuit, target) && kit.standardSuit[target].type !== type) { return; }
            if (own(types, target) && types[target] !== type) { return; }
            types[target] = type;
            out.binds[name] = target;
        });
        // a suit slider can't have the name of a number that this block prints, the block would hide it
        var again = true;
        while (again) {
            again = false;
            var printed = {};
            knobsOf(def, out).forEach(function (k) { if (!own(out.binds, k.name)) { printed[k.name] = true; } });
            Object.keys(out.binds).forEach(function (name) {
                if (again || !printed[out.binds[name]]) { return; }
                if (known[name] === 'sampler2D' && out.binds[name] !== def.binds[name]) { out.binds[name] = def.binds[name]; }
                else { delete out.binds[name]; }
                again = true;
            });
        }
        return out;
    }

    // a spec for this kind, whatever was handed in
    function cleanFor(def, spec) {
        return clean({
            kind: def.id,
            flags: spec && spec.flags, follows: spec && spec.follows, binds: spec && spec.binds, off: spec && spec.off
        });
    }

    function defOf(spec) {
        var c = clean(spec);
        if (!c) { throw new Error('SM.blocks: unknown kind of layer "' + (spec && spec.kind) + '"'); }
        return { def: KINDS[c.kind], spec: c };
    }

    // ---- expressions: the one place where a knob, a bind and a follow turn into text

    function reader(def, spec) {
        var list = knobsOf(def, spec);
        var byName = {};
        list.forEach(function (k) { byName[k.name] = k; });

        // the knob's own name, or the suit slider it is bound to
        function raw(name) {
            return byName[name] && own(spec.binds, name) ? spec.binds[name] : name;
        }
        // One knob as it is used in code. A knob that multiplies time is always
        // written (knob * iTime), and a bound one is the sum the suit keeps.
        function one(name) {
            if (byName[name] && byName[name].rate) {
                return own(spec.binds, name) ? spec.binds[name] + 'Phase' : '(' + name + ' * iTime)';
            }
            return raw(name);
        }
        // a number with everything it follows: base first, then driver by driver
        function value(name) {
            var expr = one(name);
            var drivers = byName[name] && spec.follows[name] ? spec.follows[name] : [];
            drivers.forEach(function (driver) {
                var names = followNames(name, driver);
                if (driver === 'spin') { expr += ' + ' + one(names[0]); }
                else if (driver === 'sway') { expr += ' + ' + one(names[0]) + ' * sin(TAU * ' + one(names[1]) + ')'; }
                else { expr += ' + ' + one(names[0]) + ' * ' + (kit.drivers[driver].signal || kit.drivers[driver].builtin); }
            });
            return expr;
        }
        return { list: list, byName: byName, raw: raw, one: one, value: value };
    }

    // the lines of a block after its knob lines
    function emitLines(def, spec, comments) {
        var f = flagMap(spec);
        var read = reader(def, spec);
        var x = {
            has: function (flag) { return !!f[flag]; },
            // a knob with what it follows, and the same in brackets when that is a sum
            E: read.value,
            P: function (name) { return paren(read.value(name)); },
            raw: read.raw,
            say: function (lines, key) { lines.push('// ' + SM.t('blocks.c.' + key)); },
            // Adds the last line of a layer: how its light meets what is below.
            // mask is its light at this spot, colour is the layer's own when not given.
            blend: function (lines, mask, atMostOne, colour) {
                var bright = paren(read.value('bright'));
                if (f.cut) {
                    lines.push('col *= 1.0 - clamp(' + bright + ' * ' + paren(mask) + ', 0.0, 1.0);');
                    return;
                }
                if (!colour && f.rainbow) {
                    x.say(lines, 'rainbow');
                    lines.push('vec3 c = hue(atan(uv.x, uv.y) / TAU + 0.1 * iTime);');
                    colour = 'c';
                }
                colour = colour || read.value('colour');
                if (f.over) {
                    lines.push('col = mix(col, ' + colour + ' * ' + bright + ', ' + (atMostOne ? mask : 'min(' + mask + ', 1.0)') + ');');
                } else {
                    lines.push('col += ' + colour + ' * ' + bright + ' * ' + paren(mask) + ';');
                }
            }
        };
        var lines = def.emit(x);
        return comments === false ? lines.filter(function (line) { return !isComment(line); }) : lines;
    }

    function literalOf(k, values) {
        var v = values && own(values, k.name) ? values[k.name] : undefined;
        if (typeof v === 'string') { return blocks.isLiteral(k.type, v) ? v : blocks.formatValue(k.type, k.def); }
        if (typeof v === 'number' || typeof v === 'boolean' || Array.isArray(v)) { return blocks.formatValue(k.type, v); }
        return blocks.formatValue(k.type, k.def);
    }

    // the knob lines of a block, their help comments in one column
    function knobLinesOf(def, spec, values) {
        var printed = knobsOf(def, spec).filter(function (k) { return !own(spec.binds, k.name); });
        var decls = printed.map(function (k) { return 'const ' + k.type + ' ' + k.name + ' = ' + literalOf(k, values) + ';'; });
        var column = 0;
        decls.forEach(function (d) { column = Math.max(column, d.length + 2); });
        return decls.map(function (d, i) {
            return printed[i].help ? pad(d, column) + '// ' + printed[i].help : d;
        });
    }

    // ---- the note behind a layer's name

    function joinWords(list) {
        if (list.length === 1) { return list[0]; }
        var head = list.slice(0, -1).reduce(function (a, b) { return SM.t('blocks.note.comma', { a: a, b: b }); });
        return SM.t('blocks.note.and', { a: head, b: list[list.length - 1] });
    }

    function describeOf(def, spec) {
        var f = flagMap(spec);
        var base = def.describe(f);
        var read = reader(def, spec);
        var seen = {};
        Object.keys(spec.follows).forEach(function (p) {
            if (!read.byName[p]) { return; }
            spec.follows[p].forEach(function (driver) { seen[driver] = true; });
        });
        var many = base.many ? '.many' : '';
        var does = [];
        var sounds = SOUND_DRIVERS.filter(function (driver) { return seen[driver]; }).map(function (driver) {
            return SM.t('blocks.note.sound.' + driver);
        });
        if (sounds.length) { does.push(SM.t('blocks.note.follows' + many, { list: joinWords(sounds) })); }
        if (seen.boop || seen.kick) { does.push(SM.t('blocks.note.boop' + many)); }
        if (seen.sway) { does.push(SM.t('blocks.note.sway' + many)); }
        if (seen.spin) { does.push(SM.t('blocks.note.spin' + many)); }
        var note = base.what;
        // a note that already says what the layer does gets the rest as one list
        if (does.length) {
            note = base.that ? joinWords([note].concat(does)) : SM.t('blocks.note.that', { what: note, does: joinWords(does) });
        }
        if (f.cut) { note = SM.t('blocks.note.cut', { what: note }); }
        return note;
    }

    // ---- what a block needs from the rest of the file

    function needsOf(def, spec) {
        var code = knobLinesOf(def, spec).concat(emitLines(def, spec, false)).join('\n');
        var needs = kit.needsOf(code);
        var ids = kit.identifiers(code);
        knobsOf(def, spec).forEach(function (k) {
            if (!own(spec.binds, k.name)) { return; }
            var target = spec.binds[k.name];
            if (!ids[target] && !ids[target + 'Phase']) { return; }
            var list = k.type === 'sampler2D' ? needs.sampler : needs.suit;
            if (list.indexOf(target) < 0) { list.push(target); }
        });
        return needs;
    }

    // ---- icons: one SVG path each for a 24x24 box, meant to be filled, not stroked
    var ICONS = {};
    ICONS.circle = 'M12 2.5a9.5 9.5 0 1 1 0 19a9.5 9.5 0 1 1 0 -19zM12 4.8a7.2 7.2 0 1 0 0 14.4a7.2 7.2 0 1 0 0 -14.4z';
    ICONS.hexagon = 'M22.2 12L17.1 20.83L6.9 20.83L1.8 12L6.9 3.17L17.1 3.17zM19.6 12L15.8 5.42L8.2 5.42L4.4 12L8.2 18.58L15.8 18.58z';
    ICONS.triangle = 'M12 3L21.18 18.9L2.82 18.9zM12 7.5L6.72 16.65L17.28 16.65z';
    ICONS.square = 'M4 4h16v16H4zM6.3 6.3v11.4h11.4V6.3z';
    ICONS.star = 'M12 2.6L14.53 9.32L21.7 9.65L16.09 14.13L18 21.05L12 17.1L6 21.05L7.91 14.13L2.3 9.65L9.47 9.32z';
    ICONS.heart = 'M12 20.6L3.9 12.5A5.73 5.73 0 0 1 12 4.4A5.73 5.73 0 0 1 20.1 12.5z';
    ICONS.bar = 'M6 9.2h12a2.8 2.8 0 0 1 0 5.6H6a2.8 2.8 0 0 1 0-5.6z';
    ICONS.arc = 'M2.11 10.24A11.2 11.2 0 0 1 21.89 10.24A1.3 1.3 0 0 1 19.59 11.46A8.6 8.6 0 0 0 4.41 11.46A1.3 1.3 0 0 1 2.11 10.24z';
    ICONS.rings = 'M12 1.6a10.4 10.4 0 1 1 0 20.8a10.4 10.4 0 1 1 0 -20.8zM12 3.4a8.6 8.6 0 1 0 0 17.2a8.6 8.6 0 1 0 0 -17.2zM12 6.4a5.6 5.6 0 1 1 0 11.2a5.6 5.6 0 1 1 0 -11.2zM12 8.2a3.8 3.8 0 1 0 0 7.6a3.8 3.8 0 1 0 0 -7.6z';
    ICONS.shockwave = 'M12 4.8a7.2 7.2 0 1 1 0 14.4a7.2 7.2 0 1 1 0 -14.4zM12 6.7a5.3 5.3 0 1 0 0 10.6a5.3 5.3 0 1 0 0 -10.6zM12 10a2 2 0 1 1 0 4a2 2 0 1 1 0 -4zM17.83 19.18L19.95 21.3L21.3 19.95L19.18 17.83zM4.82 17.83L2.7 19.95L4.05 21.3L6.17 19.18zM6.17 4.82L4.05 2.7L2.7 4.05L4.82 6.17zM19.18 6.17L21.3 4.05L19.95 2.7L17.83 4.82z';
    ICONS.hexgrid = 'M7.55 3.1L11.45 5.35L11.45 9.85L7.55 12.1L3.65 9.85L3.65 5.35zM7.55 4.8L5.13 6.2L5.13 9L7.55 10.4L9.97 9L9.97 6.2zM16.45 3.1L20.35 5.35L20.35 9.85L16.45 12.1L12.55 9.85L12.55 5.35zM16.45 4.8L14.03 6.2L14.03 9L16.45 10.4L18.87 9L18.87 6.2zM12 10.81L15.9 13.06L15.9 17.56L12 19.81L8.1 17.56L8.1 13.06z';
    ICONS.sweep = 'M12 1.8a10.2 10.2 0 1 1 0 20.4a10.2 10.2 0 1 1 0 -20.4zM12 3.4a8.6 8.6 0 1 0 0 17.2a8.6 8.6 0 1 0 0 -17.2zM12 12V4.7A7.3 7.3 0 0 1 18.77 9.27z';
    ICONS.spectrum = 'M2.6 14.7a1.2 1.2 0 0 1 2.4 0V20.5h-2.4zM6.6 8.7a1.2 1.2 0 0 1 2.4 0V20.5h-2.4zM10.6 4.7a1.2 1.2 0 0 1 2.4 0V20.5h-2.4zM14.6 11.7a1.2 1.2 0 0 1 2.4 0V20.5h-2.4zM18.6 16.7a1.2 1.2 0 0 1 2.4 0V20.5h-2.4z';
    ICONS.sparks = 'M9.4 5.8L10.85 11.95L17 13.4L10.85 14.85L9.4 21L7.95 14.85L1.8 13.4L7.95 11.95zM17.6 2.2L18.4 5.6L21.8 6.4L18.4 7.2L17.6 10.6L16.8 7.2L13.4 6.4L16.8 5.6zM18 14.8L18.57 17.23L21 17.8L18.57 18.37L18 20.8L17.43 18.37L15 17.8L17.43 17.23z';
    ICONS.backdrop = 'M12 7.6a4.4 4.4 0 1 1 0 8.8a4.4 4.4 0 1 1 0 -8.8zM12 4a8 8 0 1 1 0 16a8 8 0 1 1 0 -16zM12 5.3a6.7 6.7 0 1 0 0 13.4a6.7 6.7 0 1 0 0 -13.4zM12 1.1a10.9 10.9 0 1 1 0 21.8a10.9 10.9 0 1 1 0 -21.8zM12 1.8a10.2 10.2 0 1 0 0 20.4a10.2 10.2 0 1 0 0 -20.4z';
    ICONS.picture = 'M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2zM4.9 6.4v11.2h14.2V6.4zM6.3 16.3l4-5.2l2.6 3.1l1.9-2l2.9 4.1zM15.9 7.95a1.35 1.35 0 1 1 0 2.7a1.35 1.35 0 1 1 0 -2.7z';
    ICONS.trails = 'M16.6 8.4a3.6 3.6 0 1 1 0 7.2L2.8 12zM4.5 7.95L11.5 7.95L11.5 6.45L4.5 6.45zM6.5 17.55L12.5 17.55L12.5 16.05L6.5 16.05z';
    ICONS.code = 'M8.44 5.67L2.34 12L8.44 18.33L9.96 16.87L5.26 12L9.96 7.13zM14.04 7.13L18.74 12L14.04 16.87L15.56 18.33L21.66 12L15.56 5.67zM12.57 4.38L9.37 19.18L11.43 19.62L14.63 4.82z';

    // ---- what the outside sees

    function lazy(o, name, key) {
        Object.defineProperty(o, name, { enumerable: true, get: function () { return SM.t(key); } });
    }

    function publicKind(def) {
        var kind = {
            id: def.id,
            family: def.family,
            icon: ICONS[def.id],
            flags: def.flags.map(function (flag) {
                var item = { id: flag.id, group: flag.group, on: flag.on };
                lazy(item, 'label', 'blocks.flag.' + flag.id);
                lazy(item, 'hint', 'blocks.flag.' + flag.id + '.hint');
                return item;
            }),
            // amount, span and step say what the knob of a new follow starts at and how far its slider goes
            params: def.params.map(function (p) {
                var item = { id: p.id, drivers: p.drivers.slice(), amount: p.amount, span: p.span, step: p.step };
                lazy(item, 'label', 'blocks.param.' + p.id);
                return item;
            }),
            // The groups its flags belong to. required: one of them is always ticked.
            // Otherwise none says what it means when none is.
            groups: {},
            knobs: function (spec) { return knobsOf(def, cleanFor(def, spec)); },
            // ctx.comments false leaves out the comment lines
            emit: function (spec, ctx) { return emitLines(def, cleanFor(def, spec), ctx ? ctx.comments : undefined); },
            needs: function (spec) { return needsOf(def, cleanFor(def, spec)); },
            handles: function (spec) { return def.handles ? def.handles(flagMap(cleanFor(def, spec))) : []; },
            describe: function (spec) { return describeOf(def, cleanFor(def, spec)); }
        };
        lazy(kind, 'label', 'blocks.kind.' + def.id);
        lazy(kind, 'hint', 'blocks.kind.' + def.id + '.hint');
        def.flags.forEach(function (flag) {
            if (!flag.group || kind.groups[flag.group]) { return; }
            var group = { required: GROUPS[flag.group].required, none: undefined };
            lazy(group, 'label', 'blocks.group.' + flag.group);
            if (!group.required) {
                group.none = {};
                lazy(group.none, 'label', 'blocks.group.' + flag.group + '.none');
                lazy(group.none, 'hint', 'blocks.group.' + flag.group + '.none.hint');
            }
            kind.groups[flag.group] = group;
        });
        return kind;
    }

    blocks.kinds = {};
    blocks.families = ['shape', 'pattern', 'effect', 'code'];
    Object.keys(KINDS).forEach(function (id) { blocks.kinds[id] = publicKind(KINDS[id]); });

    // The spec a new layer of this kind starts with. null for an unknown kind.
    blocks.defaultSpec = function (kindId) {
        if (!own(KINDS, kindId)) { return null; }
        var def = KINDS[kindId];
        return clean({
            kind: kindId,
            flags: def.flags.filter(function (flag) { return flag.on; }).map(function (flag) { return flag.id; }),
            follows: {},
            binds: util.deepClone(def.binds),
            off: false
        });
    };

    // A spec put in its one true shape: words in print order, one choice per
    // group, nothing the kind does not know. null for an unknown kind.
    blocks.cleanSpec = function (spec) { return clean(spec); };

    // The whole "// @layer ..." line -> spec, or null for anything that is not fully understood.
    blocks.parseSpecLine = function (line) {
        var m = /^\s*\/\/\s*@layer((?:\s+\S+)+)\s*$/.exec(String(line));
        if (!m) { return null; }
        var words = m[1].trim().split(/\s+/);
        var kindId = words.shift();
        if (!own(KINDS, kindId)) { return null; }
        var def = KINDS[kindId];
        var known = universe(def);
        var raw = { kind: kindId, flags: [], follows: {}, binds: {}, off: false };
        var groups = {};
        for (var i = 0; i < words.length; i++) {
            var word = words[i];
            if (word === 'off') {
                if (raw.off) { return null; }
                raw.off = true;
                continue;
            }
            if (def.noWords) { return null; }
            var follow = /^([A-Za-z][A-Za-z0-9]*)=([A-Za-z+]+)$/.exec(word);
            var bind = /^([A-Za-z][A-Za-z0-9]*):(.+)$/.exec(word);
            if (follow) {
                var p = findParam(def, follow[1]);
                if (!p || own(raw.follows, p.id)) { return null; }
                var drivers = follow[2].split('+');
                for (var j = 0; j < drivers.length; j++) {
                    if (p.drivers.indexOf(drivers[j]) < 0 || drivers.indexOf(drivers[j]) !== j) { return null; }
                }
                raw.follows[p.id] = drivers;
            } else if (bind) {
                if (!own(known, bind[1]) || own(raw.binds, bind[1])) { return null; }
                raw.binds[bind[1]] = bind[2];
            } else {
                var index = flagIndex(def, word);
                if (index < 0 || raw.flags.indexOf(word) >= 0) { return null; }
                var group = def.flags[index].group;
                if (group) {
                    if (groups[group]) { return null; }
                    groups[group] = true;
                }
                raw.flags.push(word);
            }
        }
        var spec = clean(raw);
        // a bind that did not make it means a name the tool can't use
        var names = Object.keys(raw.binds);
        for (var n = 0; n < names.length; n++) {
            if (spec.binds[names[n]] !== raw.binds[names[n]]) { return null; }
        }
        return spec;
    };

    // spec -> the "// @layer ..." line, without indentation
    blocks.printSpecLine = function (spec) {
        var c = defOf(spec).spec;
        var words = [c.kind].concat(c.flags);
        Object.keys(c.follows).forEach(function (p) { words.push(p + '=' + c.follows[p].join('+')); });
        Object.keys(c.binds).forEach(function (name) { words.push(name + ':' + c.binds[name]); });
        if (c.off) { words.push('off'); }
        return '// @layer ' + words.join(' ');
    };

    // every knob the spec has, bound ones included, with .bound = the suit slider's name or undefined
    blocks.allKnobs = function (spec) {
        var got = defOf(spec);
        return knobsOf(got.def, got.spec).map(function (k) {
            k.bound = own(got.spec.binds, k.name) ? got.spec.binds[k.name] : undefined;
            return k;
        });
    };

    // the knobs that are printed as numbers in the block, in print order
    blocks.knobList = function (spec) {
        return blocks.allKnobs(spec).filter(function (k) { return k.bound === undefined; });
    };

    // the numbers of this spec that can follow something right now
    blocks.paramList = function (spec) {
        var got = defOf(spec);
        var present = {};
        knobsOf(got.def, got.spec).forEach(function (k) { present[k.name] = true; });
        return blocks.kinds[got.def.id].params.filter(function (p) { return present[p.id]; });
    };

    // One knob as the block's code uses it: its name, the suit slider it is
    // bound to, and for a knob that multiplies time "(knob * iTime)" or "<slider>Phase".
    blocks.knobExpr = function (spec, name) {
        var got = defOf(spec);
        return reader(got.def, got.spec).one(name);
    };

    // The inline expression of a number of the layer: the knob as above, plus
    // everything it follows.
    blocks.valueExpr = function (spec, name) {
        var got = defOf(spec);
        return reader(got.def, got.spec).value(name);
    };

    // The whole chunk of a layer as it sits in main(), without a last line break.
    // o: {name, note, spec, values, comments}. values maps knob name -> literal
    // text (a number, a bool or an array works too). comments false leaves out
    // the comment lines above the code.
    blocks.printChunk = function (o) {
        var got = defOf(o.spec);
        var note = o.note === undefined || o.note === null ? describeOf(got.def, got.spec) : String(o.note).replace(/\s+/g, ' ').trim();
        var lines = ['    // ---- ' + String(o.name).replace(/\s+/g, ' ').trim() + (note ? ': ' + note : '')];
        lines.push('    ' + blocks.printSpecLine(got.spec));
        lines.push(got.spec.off ? '    if (false) {' : '    {');
        knobLinesOf(got.def, got.spec, o.values).concat(emitLines(got.def, got.spec, o.comments)).forEach(function (line) {
            lines.push('        ' + line);
        });
        lines.push('    }');
        return lines.join('\n');
    };

    // Code cut into its words, numbers and signs, with single spaces between
    // them. Comments and spacing are gone, everything else is still there.
    var TOKEN = new RegExp([
        '[A-Za-z_][A-Za-z0-9_]*',
        '\\d+\\.?\\d*(?:[eE][-+]?\\d+)?[uUfF]?',
        '\\.\\d+(?:[eE][-+]?\\d+)?[fF]?',
        '<<=|>>=|\\+\\+|--|<<|>>|<=|>=|==|!=|&&|\\|\\||\\^\\^|[-+*\\/%&|^]=',
        '\\S'
    ].join('|'), 'g');

    blocks.squeeze = function (text) {
        return (kit.stripComments(text).match(TOKEN) || []).join(' ');
    };

    // true when two pieces of code differ in comments and spacing only
    blocks.sameCode = function (a, b) {
        return blocks.squeeze(a) === blocks.squeeze(b);
    };

    // The spec with one flag ticked or unticked. A group keeps one choice, and
    // a group that needs a choice can't be emptied.
    blocks.setFlag = function (spec, flagId, on) {
        var got = defOf(spec);
        var index = flagIndex(got.def, flagId);
        if (index < 0) { return got.spec; }
        var group = got.def.flags[index].group;
        var flags = got.spec.flags.filter(function (id) {
            return id !== flagId && !(on && group && got.def.flags[flagIndex(got.def, id)].group === group);
        });
        var binds = util.deepClone(got.spec.binds);
        if (on) {
            flags.push(flagId);
            var extra = (got.def.flagBinds && got.def.flagBinds[flagId]) || {};
            Object.keys(extra).forEach(function (name) { if (!own(binds, name)) { binds[name] = extra[name]; } });
        } else if (group && GROUPS[group].required) {
            return got.spec;
        }
        return clean({ kind: got.spec.kind, flags: flags, follows: got.spec.follows, binds: binds, off: got.spec.off });
    };

    // ---- handles: where the dots sit and what dragging one does

    function numberOf(values, k) {
        var v = values && own(values, k.name) ? values[k.name] : k.def;
        if (typeof v === 'string') { v = blocks.parseValue(k.type, v); }
        return v === null || v === undefined ? k.def : v;
    }

    function handleFrame(got, h, values) {
        var byName = {};
        knobsOf(got.def, got.spec).forEach(function (k) { byName[k.name] = k; });
        function num(name) { return byName[name] && byName[name].type !== 'sampler2D' ? numberOf(values, byName[name]) : 0; }
        var origin = [0, 0];
        var turns = 0;
        if (h.origin && byName[h.origin]) { origin = num(h.origin); }
        if (h.copy) {
            // the first copy sits straight up, the whole ring turns with orbit
            var ring = 2 * Math.PI * num('orbit');
            origin = [-Math.sin(ring) * num('away'), Math.cos(ring) * num('away')];
            turns = num('orbit');
        }
        var dir = h.dir || [0, 1];
        return { byName: byName, num: num, origin: origin, turns: turns, base: Math.atan2(-dir[0], dir[1]) / (2 * Math.PI) };
    }

    // a point that sits `reach` away from `origin`, `turns` counter clockwise from straight up
    function polar(origin, turns, reach) {
        var a = 2 * Math.PI * turns;
        return [origin[0] - Math.sin(a) * reach, origin[1] + Math.cos(a) * reach];
    }

    // Where the dot of a handle sits, in uv units: [0, 0] is the middle, the
    // edge of the round screen is 0.5 away, y points up. values maps knob name
    // -> number, array or literal text, missing ones take the default.
    //   move      the dot sits on the knob's own value
    //   distance  it sits that far from the middle, turned by the knob in `also`
    //   radius    it sits that far from the origin, in the direction `dir`
    //   angle     it sits a bit past the knobs in `reach`, in the direction `dir`
    // `dir` turns with the layer's turn knob. With `copy` the origin is the
    // first of the copies around the middle.
    blocks.handlePoint = function (spec, h, values) {
        var got = defOf(spec);
        var fr = handleFrame(got, h, values);
        var value = fr.num(h.knob);
        if (h.type === 'move') { return [value[0], value[1]]; }
        if (h.type === 'distance') { return polar([0, 0], h.also ? fr.num(h.also) : 0, value); }
        if (h.type === 'angle') {
            var reach = HANDLE_PAD;
            (h.reach || []).forEach(function (name) { reach += fr.num(name); });
            return polar(fr.origin, fr.base + fr.turns + value, reach);
        }
        return polar(fr.origin, fr.base + fr.turns + (fr.byName.turn ? fr.num('turn') : 0), value);
    };

    function snap(k, v) {
        if (k.step) { v = Math.round(v / k.step) * k.step; }
        v = util.clamp(v, k.min, k.max);
        return k.type === 'int' ? Math.round(v) : Number(v.toFixed(6));
    }

    // an angle in turns: a full turn is the same as none
    function snapTurn(k, turns) {
        var v = snap(k, util.fract(turns));
        return v >= 1 ? snap(k, 0) : v;
    }

    // The new knob values when the dot of a handle is dragged to a point (uv
    // units). Returns a map knob name -> value, each kept inside its knob's range.
    blocks.handleDrag = function (spec, h, values, point) {
        var got = defOf(spec);
        var fr = handleFrame(got, h, values);
        var k = fr.byName[h.knob];
        var out = {};
        if (!k) { return out; }
        var dx = point[0] - fr.origin[0], dy = point[1] - fr.origin[1];
        var far = Math.sqrt(dx * dx + dy * dy);
        // the angle of the drag in turns, counter clockwise from straight up
        var turns = Math.atan2(-dx, dy) / (2 * Math.PI);
        if (h.type === 'move') {
            out[k.name] = [snap(k, point[0]), snap(k, point[1])];
        } else if (h.type === 'distance') {
            out[k.name] = snap(k, far);
            if (h.also && fr.byName[h.also]) { out[h.also] = snapTurn(fr.byName[h.also], turns); }
        } else if (h.type === 'angle') {
            out[k.name] = snapTurn(k, turns - fr.base - fr.turns);
        } else {
            out[k.name] = snap(k, far);
        }
        return out;
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.blocks; }
})(typeof window !== 'undefined' ? window : globalThis);
