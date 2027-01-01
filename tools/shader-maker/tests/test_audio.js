// Tests for js/audio.js: the suit's sound chain, the test music and the sound sources.
// Run it with: node tests/test_audio.js
// Python 3 with numpy does the comparisons when it is installed. Without it those groups
// say so, and the numbers kept in this file still check the maths.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const audio = require('../js/audio.js');
const SM = globalThis.SM;

const N = 1024;          // samples in one look at the sound
const W = 512;           // texels in one row
const RATE = 44100;

// ---------- counting and reporting

let total = 0;
let inGroup = 0;
let finished = false;

// a promise that never settles would let Node leave quietly, half way through
process.on('exit', function (code) {
    if (!finished && code === 0) {
        console.error('the tests stopped before the end');
        process.exitCode = 1;
    }
});

function check(ok, message) {
    total += 1;
    inGroup += 1;
    if (!ok) { assert.fail(message); }
}

function same(actual, expected, message) {
    check(actual === expected, message + ': got ' + String(actual) + ', wanted ' + String(expected));
}

function near(actual, expected, tolerance, message) {
    check(Math.abs(actual - expected) <= tolerance,
        message + ': got ' + actual + ', wanted ' + expected + ' give or take ' + tolerance);
}

function alike(actual, expected, message) {
    let ok = true;
    try { assert.deepStrictEqual(actual, expected); } catch (e) { ok = false; }
    check(ok, message + ': got ' + JSON.stringify(actual) + ', wanted ' + JSON.stringify(expected));
}

async function group(name, fn) {
    inGroup = 0;
    const note = await fn();
    console.log('ok    ' + name + ' (' + inGroup + ')' + (note ? ', ' + note : ''));
}

function skip(name, why) {
    console.log('skip  ' + name + ' (' + why + ')');
}

// ---------- shared numbers and small tools

// What the suit runs with today, the audio_capture block of its config.yaml:
// a fixed gain of 10, no automatic gain, no noise filter.
const SUIT_NOW = {
    ref_level: 50.0, noise_filter: false, auto_gain: false, min_gain: 10.0, max_gain: 5.0,
    peak_attack: 0.2, peak_release: 0.3, max_freq_hz: 6000.0, band_edges_hz: [150.0, 800.0],
    noise_gate: 0.02, max_peak_jump: 0.5, smooth_factor: 0.4
};

// The defaults in the engine's code, written out a second time here on purpose.
const CODE_DEFAULTS = {
    ref_level: 50.0, noise_filter: true, auto_gain: true, min_gain: 1.0, max_gain: 5.0,
    peak_attack: 0.4, peak_release: 0.15, max_freq_hz: 6000.0, band_edges_hz: [150.0, 800.0],
    noise_gate: 0.02, max_peak_jump: 0.5, smooth_factor: 0.3
};

function withValues(base, changes) { return Object.assign({}, base, changes); }

// a small repeatable noise source, -1..1. The python side has the same one.
function lcg(seed) {
    let s = seed >>> 0;
    return function () {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 2147483648 - 1;
    };
}

function mod(a, n) { const r = a % n; return r < 0 ? r + n : r; }

function meanOf(values, from, to) {
    let sum = 0;
    for (let i = from; i <= to; i++) { sum += values[i]; }
    return sum / (to - from + 1);
}

function sumOf(values, from, to) {
    let sum = 0;
    for (let i = from; i < to; i++) { sum += values[i]; }
    return sum;
}

function biggestGap(a, b, from, to) {
    let worst = 0;
    for (let i = from; i < to; i++) {
        const d = Math.abs(a[i] - b[i]);
        if (!(d <= worst)) { worst = d; }
    }
    return worst;
}

// the 1024 samples of a looped sound from sample number `start` on
function loopPart(samples, start) {
    const out = new Float32Array(N);
    for (let i = 0; i < N; i++) { out[i] = samples[mod(start + i, samples.length)]; }
    return out;
}

function sameSamples(a, b) {
    if (a.length !== b.length) { return false; }
    for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) { return false; } }
    return true;
}

function bytesOf(floats) { return Buffer.from(floats.buffer, floats.byteOffset, floats.byteLength).toString('base64'); }

function floatsOf(text) {
    const bytes = Buffer.from(text, 'base64');
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return new Float32Array(copy.buffer);
}

// ---------- signals written by a formula (the python side writes the same ones)

function signal(fn) {
    const x = new Float32Array(N);
    for (let i = 0; i < N; i++) { x[i] = fn(i); }
    return x;
}

function seededNoise() {
    const next = lcg(12345);
    return signal(function () { return 0.25 * next(); });
}

const SIGNALS = {
    'sine on bin 32': signal(function (i) { return 0.5 * Math.sin(2 * Math.PI * 32 * i / N); }),
    'sine between bins 32 and 33': signal(function (i) { return 0.5 * Math.sin(2 * Math.PI * 32.5 * i / N); }),
    'impulse at sample 100': signal(function (i) { return i === 100 ? 1 : 0; }),
    'seeded noise': seededNoise(),
    'low hum on a steady push': signal(function (i) { return 0.3 + 0.4 * Math.sin(2 * Math.PI * 1 * i / N + 0.5); })
};

// Sizes worked out once with numpy (abs of rfft of the float32 samples times the float32
// Hann window) and kept here, so the transform is still checked on a machine without numpy.
const KEPT_SIZES = {
    'sine on bin 32': { 31: 64.03119432, 32: 127.8749674, 33: 64.03119251, 34: 0.04174735478 },
    'sine between bins 32 and 33': { 31: 21.80650429, 32: 108.5788454, 33: 108.5791307, 34: 21.80621677 },
    'impulse at sample 100': { 0: 0.09138035029, 1: 0.09138035029, 31: 0.09138035029, 300: 0.09138035029, 512: 0.09138035029 },
    'seeded noise': { 0: 4.470235064, 1: 4.366408342, 2: 3.145918931, 31: 3.233870161, 100: 3.164258416,
        300: 1.825052721, 511: 7.855317446, 512: 5.319501737 }
};
const KEPT_ONES = { 0: 511.4999988, 1: 256.1246588, 2: 0.167100838, 512: 0 };

// The same sizes by the slow textbook sum, with the window as numpy.hanning describes it.
function slowSizes(x) {
    const shaped = new Float64Array(N);
    const cos = new Float64Array(N);
    const sin = new Float64Array(N);
    const out = new Float64Array(N / 2 + 1);
    for (let i = 0; i < N; i++) {
        const w = Math.fround(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
        shaped[i] = Math.fround(x[i] * w);
        cos[i] = Math.cos(2 * Math.PI * i / N);
        sin[i] = Math.sin(2 * Math.PI * i / N);
    }
    for (let k = 0; k <= N / 2; k++) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < N; i++) {
            const turn = (k * i) % N;
            re += shaped[i] * cos[turn];
            im -= shaped[i] * sin[turn];
        }
        out[k] = Math.sqrt(re * re + im * im);
    }
    return out;
}

function peakOf(values) {
    let peak = 0;
    for (let i = 0; i < values.length; i++) { if (Math.abs(values[i]) > peak) { peak = Math.abs(values[i]); } }
    return peak;
}

// Some seconds of a song as loud as they are sold: a kick on every beat, a bass note
// between two kicks, a chord and hats, pushed into the limit. It is all worked out here.
function loudSong(seconds) {
    const out = new Float32Array(Math.round(seconds * RATE));
    const next = lcg(4242);
    const notes = [55, 65.4, 49, 73.4];
    for (let i = 0; i < out.length; i++) {
        const t = i / RATE;
        const beat = (t * 2) % 1;
        const note = notes[Math.floor(t / 2) % notes.length];
        let v = 1.6 * Math.exp(-beat * 5) * Math.sin(2 * Math.PI * 52 * (t * 2 - beat + beat / 2));
        v += (beat < 0.5 ? 0 : 0.8 * Math.exp(-(beat - 0.5) * 5)) * (Math.sin(2 * Math.PI * note * t) + 0.5 * Math.sin(4 * Math.PI * note * t));
        v += 0.15 * (Math.sin(2 * Math.PI * 262 * t) + Math.sin(2 * Math.PI * 330 * t) + Math.sin(2 * Math.PI * 392 * t));
        v += 0.25 * Math.exp(-((t * 4) % 1) * 8) * next();
        out[i] = v < -1 ? -1 : (v > 1 ? 1 : v);
    }
    return out;
}

// ---------- frames for the whole chain

// Ten blocks of what a microphone meets: a low tone, a middle one, a high one and hiss.
// Very quiet, far too loud (it clips) and dead silent in turn.
const LOUDNESS = [0.02, 0.05, 0.9, 0.01, 0.0, 0.03, 0.2, 0.004, 0.06, 0.015];

function roomFrames() {
    const frames = new Float32Array(LOUDNESS.length * N);
    const hiss = lcg(777);
    for (let f = 0; f < LOUDNESS.length; f++) {
        for (let i = 0; i < N; i++) {
            const n = f * N + i;
            frames[n] = LOUDNESS[f] * (0.6 * Math.sin(2 * Math.PI * 62 * n / RATE) + 0.3 * Math.sin(2 * Math.PI * 440 * n / RATE)
                + 0.2 * Math.sin(2 * Math.PI * 3100 * n / RATE) + 0.25 * hiss());
        }
    }
    return frames;
}

// the first ten blocks of the test music, as loud as the page hands them over
function musicFrames() {
    return audio.makeTestMusic({ bpm: 120 }).samples.slice(0, 10 * N);
}

// Numbers from the numpy reference below, kept so the chain is still checked without numpy.
// Room frames, spectrum row after the step given: its sum and a few texels.
const KEPT_CHAIN = [
    { name: 'the suit today', settings: SUIT_NOW, steps: {
        1: { sum: 47.02297998, texels: { 0: 0.1458048373, 69: 0.3126688600, 131: 0.3017662168, 168: 0.0554608442, 511: 0.0102164829 } },
        2: { sum: 116.0072242, texels: { 0: 0.3661303818, 69: 0.7250675559, 131: 0.7207065225, 168: 0.1368642151, 511: 0.0228876807 } },
        10: { sum: 91.23728353, texels: { 0: 0.3234947026, 69: 0.5385923386, 131: 0.5212346315, 168: 0.1286642104, 193: 0.0286219716,
            300: 0.0179826580, 420: 0.0161044672, 511: 0.0183860548 } }
    } },
    { name: 'the code defaults', settings: CODE_DEFAULTS, steps: {
        1: { sum: 0, texels: { 0: 0, 69: 0, 511: 0 } },
        2: { sum: 34.18473712, texels: { 0: 0.0935570672, 69: 0.2737982273, 131: 0.2490350008, 168: 0.0341989882, 511: 0.0009915218 } },
        10: { sum: 16.01075657, texels: { 0: 0.0564005822, 69: 0.0984470993, 131: 0.0946441740, 168: 0.0139448186, 193: 0.0060587772,
            300: 0.0014460640, 420: 0.0007154983, 511: 0.0015801733 } }
    }, peaks: [0.1727496535, 0.1154333651, 0.0983818322] },
    { name: 'automatic gain without the noise filter', settings: withValues(CODE_DEFAULTS, { noise_filter: false }), steps: {
        1: { sum: 24.77444123, texels: { 0: 0.0850528181, 69: 0.1823901683, 131: 0.1760302931, 511: 0.0011919229 } },
        2: { sum: 73.75682297, texels: { 0: 0.2050707638, 69: 0.5136711001, 131: 0.4803898931, 511: 0.0113248769 } },
        10: { sum: 42.54704400, texels: { 0: 0.1259455979, 69: 0.2764330804, 131: 0.2612270415, 168: 0.0429329798, 193: 0.0133267529,
            300: 0.0081892833, 420: 0.0062051439, 511: 0.0078795850 } }
    }, peaks: [0.2225538194, 0.1433583051, 0.1174054965] }
];
// The waveform row does not care about the settings: its sum and four texels per step.
const KEPT_WAVE = {
    1: { sum: 256.5328510, texels: { 512: 0.4940876663, 600: 0.4976260960, 800: 0.5077887177, 1023: 0.5058863163 } },
    2: { sum: 255.7755772, texels: { 512: 0.5188667774, 600: 0.5320105553, 800: 0.5081416965, 1023: 0.4862644076 } },
    10: { sum: 256.1693651, texels: { 512: 0.4953210950, 600: 0.4958599210, 800: 0.5008931160, 1023: 0.5040926337 } }
};

// ---------- the python side of the comparisons
// All of it is written here from the formulas of the chain. numpy does the transform.
const NO_NUMPY = 42;     // how the script says that numpy is not installed
const PYTHON = `
import sys, json, base64
try:
    import numpy as np
except ImportError:
    sys.exit(${NO_NUMPY})

N = 1024
W = 512
RATE = 44100.0


def lcg(seed, count):
    out = np.empty(count, dtype=np.float64)
    s = seed & 0xFFFFFFFF
    for i in range(count):
        s = (s * 1664525 + 1013904223) & 0xFFFFFFFF
        out[i] = s / 2147483648.0 - 1.0
    return out


def signals():
    n = np.arange(N)
    return {
        'sine on bin 32': 0.5 * np.sin(2 * np.pi * 32 * n / N),
        'sine between bins 32 and 33': 0.5 * np.sin(2 * np.pi * 32.5 * n / N),
        'impulse at sample 100': (n == 100).astype(np.float64),
        'seeded noise': 0.25 * lcg(12345, N),
        'low hum on a steady push': 0.3 + 0.4 * np.sin(2 * np.pi * 1 * n / N + 0.5),
    }


def sizes():
    window = np.hanning(N)
    out = {}
    for name, x in signals().items():
        x32 = x.astype(np.float32)
        shaped = x32 * window.astype(np.float32)
        out[name] = {
            # the plain recipe
            'plain': np.abs(np.fft.rfft(x32 * window)).tolist(),
            # single precision samples times a single precision window, as on the suit
            'suit': np.abs(np.fft.rfft(shaped)).astype(np.float64).tolist(),
            # the same product, with the transform itself in double precision
            'suit64': np.abs(np.fft.rfft(shaped.astype(np.float64))).tolist(),
        }
    return out


def axis(top_hz):
    freqs = np.logspace(np.log10(20.0), np.log10(top_hz), W)
    return freqs, np.clip((freqs / (RATE / N)).astype(int), 0, W - 1)


def band_ranges(freqs, edges):
    cuts = [0] + [int(np.searchsorted(freqs, e)) for e in edges] + [W]
    return [[cuts[i], max(cuts[i + 1], cuts[i] + 1)] for i in range(len(cuts) - 1)]


class Chain:
    def __init__(self, s, exact):
        self.s = s
        self.exact = exact
        self.window = np.hanning(N).astype(np.float32)
        self.freqs, self.bins = axis(s['max_freq_hz'])
        self.bands = band_ranges(self.freqs, s['band_edges_hz'])
        self.follow = np.zeros(len(self.bands), dtype=np.float32)
        self.floor = None
        self.spec = np.zeros(W, dtype=np.float32)

    def step(self, frame):
        s = self.s
        shaped = frame * self.window
        # exact: the transform in double precision, whatever numpy would pick by itself
        raw = np.fft.rfft(shaped.astype(np.float64) if self.exact else shaped)
        m = np.abs(raw[:W]).astype(np.float32)[self.bins]
        if s['noise_filter']:
            if self.floor is None:
                self.floor = m.copy()
            else:
                self.floor = self.floor * (1.0 - 0.01) + m * 0.01
            m = np.maximum(m - self.floor, 0.0)
        m /= s['ref_level']
        if s['auto_gain']:
            for b, (lo, hi) in enumerate(self.bands):
                part = m[lo:hi]
                top = float(part.max()) if part.size else 0.0
                if not np.isfinite(top):
                    top = 0.0
                top = min(top, self.follow[b] + s['max_peak_jump'])
                speed = s['peak_attack'] if top > self.follow[b] else s['peak_release']
                self.follow[b] += (top - self.follow[b]) * speed
                if self.follow[b] > s['noise_gate']:
                    g = np.clip(1.0 / self.follow[b], s['min_gain'], s['max_gain'])
                else:
                    g = s['min_gain']
                m[lo:hi] = part * g
        else:
            m *= s['min_gain']
        m = np.clip(m, 0.0, 1.0).astype(np.float32)
        self.spec = self.spec * s['smooth_factor'] + m * (1.0 - s['smooth_factor'])
        wave = np.clip((frame[-W:] + 1.0) * 0.5, 0.0, 1.0)
        return np.concatenate([self.spec, wave]).astype(np.float32)


def pack(values):
    return base64.b64encode(np.asarray(values).astype('<f4').tobytes()).decode('ascii')


def main():
    job = json.loads(sys.argv[1])
    sets = [np.frombuffer(base64.b64decode(a), dtype='<f4').reshape(-1, N) for a in sys.argv[2:]]
    out = {'numpy': np.__version__, 'sizes': sizes(), 'runs': {}, 'axis': {}, 'bands': {}, 'hz': {}}
    out['window'] = pack(np.hanning(N).astype(np.float32))
    for run in job['runs']:
        chain = Chain(run['settings'], run['exact'])
        out['runs'][run['name']] = [pack(chain.step(f)) for f in sets[run['frames']]]
    for top in job['tops']:
        freqs, bins = axis(top)
        out['axis'][str(top)] = [int(v) for v in bins]
        out['hz'][str(top)] = [float(v) for v in freqs]
        out['bands'][str(top)] = band_ranges(freqs, job['edges'])
    sys.stdout.write(json.dumps(out))


main()
`;

// Asks python for the reference numbers: {answer}, or {why} when there is no python3 with
// numpy to ask or it does not answer. A script that runs and then fails is a failed test.
// The job and the frames go in as arguments and nothing through stdin. A megabyte written
// into the stdin of a child now and then never arrives (seen on macOS, about one run in 200),
// and then both sides wait for each other.
function askPython(job, frameSets) {
    const run = spawnSync('python3', ['-c', PYTHON, JSON.stringify(job)].concat(frameSets), {
        stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 1 << 28, timeout: 60000
    });
    if (run.error) {
        if (run.error.code === 'ENOENT') { return { why: 'python3 was not found' }; }
        if (run.error.code === 'ETIMEDOUT') { return { why: 'python3 did not answer within a minute' }; }
        assert.fail('python3 could not be asked: ' + String(run.error));
    }
    if (run.status === NO_NUMPY) { return { why: 'python3 is there, numpy is not' }; }
    if (run.status !== 0) {
        // a python that is no python (a stub that only says how to install one) is no failure of ours
        if (String(run.stderr).indexOf('Traceback') < 0) { return { why: 'python3 did not run, exit code ' + run.status }; }
        assert.fail('the python reference failed: ' + run.stderr);
    }
    return { answer: JSON.parse(run.stdout) };
}

// the settings the chain is compared with, the first one is the suit's own
const CHAIN_CASES = [
    { name: 'the suit today, automatic gain off', settings: SUIT_NOW },
    { name: 'the code defaults, automatic gain and noise filter on', settings: CODE_DEFAULTS },
    { name: 'automatic gain on, noise filter off', settings: withValues(CODE_DEFAULTS, { noise_filter: false, peak_attack: 0.2, peak_release: 0.3 }) },
    { name: 'the suit today with automatic gain switched on', settings: withValues(SUIT_NOW, { auto_gain: true }) },
    { name: 'five bands up to 22050 Hz, no smoothing', settings: withValues(CODE_DEFAULTS, {
        max_freq_hz: 22050.0, band_edges_hz: [60.0, 250.0, 2000.0, 6000.0], smooth_factor: 0.0, max_peak_jump: 0.05, noise_gate: 0.001 }) }
];
const AXIS_TOPS = [6000.0, 22050.0, 8000.0, 4000.0, 16000.0];

// ---------- stand-ins for the browser
// They make no sound. They write down what was asked of them, and time only moves when a
// test moves it.

function FakeParam(value) {
    this.value = value;
    this.log = [];
}
FakeParam.prototype.setValueAtTime = function (v, t) { this.log.push(['set', v, t]); this.value = v; return this; };
FakeParam.prototype.linearRampToValueAtTime = function (v, t) { this.log.push(['ramp', v, t]); this.value = v; return this; };
FakeParam.prototype.cancelScheduledValues = function (t) { this.log.push(['cancel', t]); return this; };

function fakeAudio(options) {
    const o = options || {};
    const made = [];
    let refusals = o.failFirst || 0;
    function Context(asked) {
        if (refusals > 0) {
            refusals -= 1;
            throw new Error('no context to be had right now');
        }
        if (o.refuseRate && asked && asked.sampleRate) { throw new Error('this rate is not on offer'); }
        this.asked = asked || null;
        this.sampleRate = (asked && asked.sampleRate && !o.ownRate) ? asked.sampleRate : (o.ownRate || 48000);
        this.currentTime = 0;
        this.state = o.asleep ? 'suspended' : 'running';
        this.outputLatency = o.latency || 0;
        this.destination = { name: 'speakers' };
        this.players = [];
        this.gains = [];
        this.buffers = [];
        this.analysers = [];
        this.inputs = [];
        this.resumed = 0;
        this.closed = 0;
        made.push(this);
    }
    Context.prototype.createGain = function () {
        const node = { gain: new FakeParam(1), to: [], connect: function (x) { node.to.push(x); }, disconnect: function () { node.to = []; } };
        this.gains.push(node);
        return node;
    };
    Context.prototype.createBuffer = function (channels, length, rate) {
        const data = new Float32Array(length);
        const buffer = { numberOfChannels: channels, length: length, sampleRate: rate, data: data, getChannelData: function () { return data; } };
        if (!o.oldBuffers) { buffer.copyToChannel = function (from) { data.set(from); }; }
        this.buffers.push(buffer);
        return buffer;
    };
    Context.prototype.createBufferSource = function () {
        if (o.noPlayers && !o.noPlayers.mended) {
            o.noPlayers.asked += 1;
            throw new Error('no players here');
        }
        const node = { buffer: null, loop: false, playbackRate: new FakeParam(1), starts: [], stops: [], to: [], onended: null,
            connect: function (x) { node.to.push(x); },
            disconnect: function () { node.to = []; },
            start: function (when, offset) { node.starts.push({ when: when, offset: offset }); },
            stop: function (when) { node.stops.push(when); } };
        this.players.push(node);
        return node;
    };
    Context.prototype.createAnalyser = function () {
        const ctx = this;
        const node = { fftSize: 2048, smoothingTimeConstant: 0.8, reads: 0, to: [], connect: function (x) { node.to.push(x); } };
        if (!o.bytesOnly) {
            node.getFloatTimeDomainData = function (out) {
                node.reads += 1;
                o.hear(out, ctx);
            };
        }
        node.getByteTimeDomainData = function (out) {
            node.reads += 1;
            o.hearBytes(out, ctx);
        };
        this.analysers.push(node);
        return node;
    };
    Context.prototype.createMediaStreamSource = function (stream) {
        if (o.refuseStream && o.refuseStream(this)) { throw new Error('the rates do not match'); }
        const node = { stream: stream, to: [], cut: 0, connect: function (x) { node.to.push(x); }, disconnect: function () { node.cut += 1; } };
        this.inputs.push(node);
        return node;
    };
    if (o.decode) {
        Context.prototype.decodeAudioData = function (bytes) { return Promise.resolve(o.decode(bytes)); };
    }
    Context.prototype.resume = function () {
        this.resumed += 1;
        if (!o.stayAsleep) { this.state = 'running'; }
        return Promise.resolve();
    };
    Context.prototype.close = function () {
        this.closed += 1;
        this.state = 'closed';
        return Promise.resolve();
    };
    return { AudioContext: Context, made: made };
}

function fakeDocument() {
    const listeners = {};
    return {
        hidden: false,
        listeners: listeners,
        addEventListener: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); },
        removeEventListener: function (name, fn) { listeners[name] = (listeners[name] || []).filter(function (f) { return f !== fn; }); },
        fire: function (name) { (listeners[name] || []).slice().forEach(function (fn) { fn({ type: name }); }); },
        listening: function () { return Object.keys(listeners).reduce(function (n, k) { return n + listeners[k].length; }, 0); }
    };
}

function fakeStream() {
    const track = { stopped: 0, listeners: {}, stop: function () { track.stopped += 1; }, addEventListener: function (name, fn) { track.listeners[name] = fn; } };
    return { track: track, getTracks: function () { return [track]; }, getAudioTracks: function () { return [track]; } };
}

// answer() gives what getUserMedia gives: a promise, or it throws
function fakeMicrophone(answer) {
    const asked = [];
    return { asked: asked, getUserMedia: function (wish) { asked.push(wish); return answer(); } };
}

function refusal(name) {
    const e = new Error(name);
    e.name = name;
    return e;
}

function soundBuffer(channels, rate) {
    return { numberOfChannels: channels.length, length: channels[0].length, sampleRate: rate, getChannelData: function (c) { return channels[c]; } };
}

function fakeDecoder(options) {
    const o = options || {};
    const made = [];
    function Offline(channels, length, rate) {
        this.channels = channels;
        this.length = length;
        this.sampleRate = rate;
        this.decoded = 0;
        made.push(this);
    }
    Offline.prototype.decodeAudioData = function (bytes, ok, bad) {
        this.decoded += 1;
        let result = null;
        let failure = null;
        try { result = o.decode(bytes); } catch (e) { failure = e; }
        if (o.callbacks) {
            // the old way: no promise, one of the two functions is called later
            setTimeout(function () { if (failure) { bad(failure); } else { ok(result); } }, 0);
            return undefined;
        }
        return failure ? Promise.reject(failure) : Promise.resolve(result);
    };
    return { OfflineAudioContext: Offline, made: made };
}

// a file as the browser hands it over: a name, a size and a way to get at its bytes
function fakeFile(name, floats, wait) {
    const bytes = floats.buffer.slice(floats.byteOffset, floats.byteOffset + floats.byteLength);
    return {
        name: name,
        size: bytes.byteLength,
        arrayBuffer: function () {
            return new Promise(function (resolve) { setTimeout(function () { resolve(bytes); }, wait || 0); });
        }
    };
}

// a decoder for fakeFile: the bytes are the samples, one channel at 44100 Hz
function plainDecode(bytes) { return soundBuffer([new Float32Array(bytes)], RATE); }

function ramp(length, step) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) { out[i] = i * step; }
    return out;
}

function sentence(key) { return SM.t(key); }

// ---------- the music, measured

// how much there is between two frequencies in the 1024 samples that start at a beat
// (plus a shift in seconds). lo and hi are FFT bins, both counted.
function loudness(music, beat, shift, lo, hi) {
    const start = Math.round(beat * music.beatSamples + shift * RATE);
    const sizes = audio.fftMag(loopPart(music.samples, start));
    let e = 0;
    for (let k = lo; k <= hi; k++) { e += sizes[k] * sizes[k]; }
    return e;
}

// The share of a stretch of sound that lies between two frequencies, by a slow and fine
// transform (steps of about 2 Hz), so it does not lean on the code under test.
function shareBetween(samples, start, length, loHz, hiHz) {
    const shaped = new Float64Array(length);
    let all = 0;
    for (let i = 0; i < length; i++) {
        shaped[i] = samples[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (length - 1)));
        all += shaped[i] * shaped[i];
    }
    const stepHz = RATE / (2 * length);
    let part = 0;
    for (let f = Math.ceil(loHz / stepHz) * stepHz; f < hiHz; f += stepHz) {
        const w = 2 * Math.PI * f / RATE;
        let re = 0;
        let im = 0;
        for (let i = 0; i < length; i++) {
            re += shaped[i] * Math.cos(w * i);
            im -= shaped[i] * Math.sin(w * i);
        }
        part += re * re + im * im;
    }
    // on this grid the positive frequencies add up to `length` times the summed squares
    return part / (length * all);
}

// "the low sounds" as a shader of the tool sees them: the mean of the spectrum between
// 45 and 150 Hz, which is texels 69 to 180 when the axis ends at 6000 Hz
function lowSounds(texture) { return meanOf(texture, 69, 180); }

// Plays the loop twice through a source and a chain, one look per sixtieth of a second,
// and gives for every beat of the second pass what the low sounds do right after the kick
// (the highest value in the first 100 ms) and just before the next one (the last look).
function pulseOfTheLoop(bpm, level, settings) {
    const src = audio.createSource();
    src.setMusic({ bpm: bpm });
    src.setMode('music');
    src.setLevel(level);
    const spectrum = new audio.Spectrum(settings);
    const read = function (t) { return src.read(t); };
    const music = audio.makeTestMusic({ bpm: bpm });
    const beatSeconds = music.beatSamples / RATE;
    const beats = [];
    for (let frame = 0; frame / 60 < 2 * music.seconds; frame++) {
        const t = frame / 60;
        spectrum.advance(t, read);
        const position = src.beatAt(t);
        const beat = Math.floor(position + 1e-9);
        if (beat < music.beats || beat >= 2 * music.beats) { continue; }
        const since = (position - beat) * beatSeconds;
        const entry = beats[beat - music.beats] || (beats[beat - music.beats] = { after: 0, before: 0 });
        const low = lowSounds(spectrum.texture);
        if (since < 0.1 && low > entry.after) { entry.after = low; }
        entry.before = low;
    }
    src.dispose();
    return beats;
}

// ---------- the house rules, for the two files of this part

// Walks a JavaScript file and hands back its comments: the text after a double slash, and
// inside a backtick string (the python above) the text after a hash sign.
function commentsOf(text) {
    const found = [];
    const slash = '/';
    const quotes = '\'"';
    let inTemplate = false;
    text.split('\n').forEach(function (line, index) {
        let quote = null;
        for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (inTemplate) {
                if (c === '\\') { i += 1; continue; }
                if (c === '`') { inTemplate = false; continue; }
                if (c === '#') {
                    const end = line.indexOf('`', i);
                    found.push({ line: index + 1, text: end < 0 ? line.slice(i + 1) : line.slice(i + 1, end) });
                    if (end < 0) { break; }
                    i = end - 1;
                }
                continue;
            }
            if (quote) {
                if (c === '\\') { i += 1; continue; }
                if (c === quote) { quote = null; }
                continue;
            }
            if (quotes.indexOf(c) >= 0) { quote = c; continue; }
            if (c === '`') { inTemplate = true; continue; }
            if (c === slash && line[i + 1] === slash) {
                found.push({ line: index + 1, text: line.slice(i + 2) });
                break;
            }
        }
    });
    return found;
}

// ---------- the tests

async function main() {
    // the same frames go to python and, further down, through the chain here
    const frameSets = [['room', roomFrames()], ['music', musicFrames()]];
    const asked = askPython({
        runs: [].concat.apply([], frameSets.map(function (set, which) {
            return [].concat.apply([], CHAIN_CASES.map(function (c) {
                return [true, false].map(function (exact) {
                    return { name: set[0] + ' | ' + c.name + ' | ' + (exact ? 'exact' : 'plain'), frames: which, settings: c.settings, exact: exact };
                });
            }));
        })),
        tops: AXIS_TOPS,
        edges: CODE_DEFAULTS.band_edges_hz
    }, frameSets.map(function (set) { return bytesOf(set[1]); }));
    const numpy = asked.answer || null;
    const noNumpy = asked.why;

    await group('settings', function () {
        alike(audio.settingsFromConfig(), CODE_DEFAULTS, 'no block at all gives the defaults of the engine code');
        [undefined, null, {}, 'text', 5, [], true].forEach(function (nothing) {
            alike(audio.settingsFromConfig(nothing), CODE_DEFAULTS, 'defaults for ' + JSON.stringify(nothing));
        });
        alike(audio.defaults, CODE_DEFAULTS, 'audio.defaults');
        alike(audio.settingsFromConfig(SUIT_NOW), SUIT_NOW, 'a full block comes back as it is');
        // every key on its own
        const other = { ref_level: 80, noise_filter: false, auto_gain: false, min_gain: 2.5, max_gain: 9, peak_attack: 0.9,
            peak_release: 0.05, max_freq_hz: 12000, band_edges_hz: [60, 250, 2000], noise_gate: 0.1, max_peak_jump: 0.25, smooth_factor: 0.75 };
        Object.keys(other).forEach(function (key) {
            const one = {};
            one[key] = other[key];
            const wanted = withValues(CODE_DEFAULTS, one);
            alike(audio.settingsFromConfig(one), wanted, 'only ' + key + ' given');
        });
        // a block from the public config has fewer keys, the rest are defaults
        alike(audio.settingsFromConfig({ ref_level: 50.0, noise_filter: false, auto_gain: true, min_gain: 1.0, max_gain: 5.0, peak_attack: 0.2, peak_release: 0.3 }),
            withValues(CODE_DEFAULTS, { noise_filter: false, peak_attack: 0.2, peak_release: 0.3 }), 'a short block');
        // values the engine could not run with take the default
        alike(audio.settingsFromConfig({ ref_level: '50', min_gain: null, max_gain: NaN, smooth_factor: Infinity, max_freq_hz: [6000],
            noise_gate: {}, peak_attack: true }), CODE_DEFAULTS, 'text, nothing, not a number and lists where a number belongs');
        // switches the way Python reads them
        [[0, false], ['', false], [null, false], [[], false], [{}, false], [false, false],
            [1, true], ['no', true], [[0], true], [{ a: 1 }, true], [true, true], [0.5, true]].forEach(function (pair) {
            same(audio.settingsFromConfig({ noise_filter: pair[0] }).noise_filter, pair[1], 'noise_filter ' + JSON.stringify(pair[0]));
            same(audio.settingsFromConfig({ auto_gain: pair[0] }).auto_gain, pair[1], 'auto_gain ' + JSON.stringify(pair[0]));
        });
        // band edges
        alike(audio.settingsFromConfig({ band_edges_hz: [] }).band_edges_hz, [], 'no edges at all is allowed');
        alike(audio.settingsFromConfig({ band_edges_hz: '150' }).band_edges_hz, [150, 800], 'edges as text');
        alike(audio.settingsFromConfig({ band_edges_hz: [150, 'x'] }).band_edges_hz, [150, 800], 'one bad edge');
        const mine = [100, 1000];
        const made = audio.settingsFromConfig({ band_edges_hz: mine });
        made.band_edges_hz.push(5000);
        alike(mine, [100, 1000], 'the edges are copied, not shared');
        audio.settingsFromConfig().band_edges_hz.push(1);
        alike(audio.settingsFromConfig().band_edges_hz, [150, 800], 'the defaults cannot be spoilt');
        alike(Object.keys(audio.settingsFromConfig({ device: 'usb', ref_level: 60 })).sort(), Object.keys(CODE_DEFAULTS).sort(), 'unknown keys are dropped');
        // the fixed numbers of the engine
        same(audio.FFT_SIZE, 1024, 'FFT_SIZE');
        same(audio.WIDTH, 512, 'WIDTH');
        same(audio.SAMPLE_RATE, 44100, 'SAMPLE_RATE');
        same(audio.PROCESS_HZ, 60, 'PROCESS_HZ');
        near(audio.BLOCK_SECONDS, 1024 / 44100, 1e-15, 'BLOCK_SECONDS');
        same(SM.audio, audio, 'the module is SM.audio');
    });

    await group('log axis', function () {
        function firstTexel(bin, settings) {
            for (let i = 0; i < W; i++) { if (audio.texelBin(i, settings) >= bin) { return i; } }
            return -1;
        }
        const top6000 = withValues(CODE_DEFAULTS, { max_freq_hz: 6000.0 });
        const top22050 = withValues(CODE_DEFAULTS, { max_freq_hz: 22050.0 });
        // up to 6000 Hz: bin 0 fills texels 0 to 68
        for (let i = 0; i <= 68; i++) { check(audio.texelBin(i, top6000) === 0, 'texel ' + i + ' shows bin 0 (top 6000)'); }
        [[1, 69], [2, 131], [3, 168], [4, 193]].forEach(function (pair) {
            same(firstTexel(pair[0], top6000), pair[1], 'top 6000: first texel of bin ' + pair[0]);
            same(audio.texelBin(pair[1], top6000), pair[0], 'top 6000: texel ' + pair[1]);
            same(audio.texelBin(pair[1] - 1, top6000), pair[0] - 1, 'top 6000: texel ' + (pair[1] - 1));
        });
        same(audio.texelBin(511, top6000), 139, 'top 6000: the last texel shows bin 139');
        [[1, 56], [2, 107], [3, 137], [4, 158]].forEach(function (pair) {
            same(firstTexel(pair[0], top22050), pair[1], 'top 22050: first texel of bin ' + pair[0]);
            same(audio.texelBin(pair[1], top22050), pair[0], 'top 22050: texel ' + pair[1]);
            same(audio.texelBin(pair[1] - 1, top22050), pair[0] - 1, 'top 22050: texel ' + (pair[1] - 1));
        });
        same(audio.texelBin(511, top22050), 511, 'top 22050: the last texel is clamped to bin 511');
        // the whole table: whole numbers from 0 to 511 that never go down
        [top6000, top22050, withValues(CODE_DEFAULTS, { max_freq_hz: 44100.0 }), withValues(CODE_DEFAULTS, { max_freq_hz: 300.0 })].forEach(function (s) {
            const table = audio.texelBins(s);
            let fine = table.length === W;
            for (let i = 0; i < W; i++) {
                const bin = audio.texelBin(i, s);
                fine = fine && bin === table[i] && Number.isInteger(bin) && bin >= 0 && bin <= 511 && (i === 0 || bin >= table[i - 1]);
            }
            check(fine, 'the table for top ' + s.max_freq_hz + ' is whole, in range, rising, and texelBins agrees with texelBin');
        });
        same(audio.texelBin(511, withValues(CODE_DEFAULTS, { max_freq_hz: 44100.0 })), 511, 'a top above 22050 Hz is clamped to the last bin');
        same(audio.texelBin(69), 1, 'no settings means the defaults');
        // a texel number outside the row is pulled in, a fraction is cut
        same(audio.texelBin(-5, top6000), 0, 'texel -5');
        same(audio.texelBin(600, top6000), 139, 'texel 600');
        same(audio.texelBin(69.9, top6000), 1, 'texel 69.9');
        same(audio.texelBin(68.9, top6000), 0, 'texel 68.9');
        // the frequencies behind it: 20 Hz to the top in equal steps of pitch
        near(audio.texelHz(0, top6000), 20, 1e-9, 'texel 0 is 20 Hz');
        near(audio.texelHz(511, top6000), 6000, 1e-6, 'texel 511 is the top');
        near(audio.texelHz(511, top22050), 22050, 1e-6, 'texel 511 is the top (22050)');
        const ratio = Math.pow(300, 1 / 511);
        let even = true;
        for (let i = 1; i < W; i++) { even = even && Math.abs(audio.texelHz(i, top6000) / audio.texelHz(i - 1, top6000) - ratio) < 1e-9; }
        check(even, 'every texel is the same step of pitch above the one before');
        near(audio.texelHz(69, top6000), 43.2, 0.2, 'texel 69 is just above 43.07 Hz, where bin 1 starts');
        // the bands of the automatic gain
        alike(audio.bandSlices(top6000), [{ start: 0, end: 181 }, { start: 181, end: 331 }, { start: 331, end: 512 }], 'bands with the defaults');
        alike(audio.bandSlices(), [{ start: 0, end: 181 }, { start: 181, end: 331 }, { start: 331, end: 512 }], 'bands with no settings');
        alike(audio.bandSlices(top22050), [{ start: 0, end: 147 }, { start: 147, end: 270 }, { start: 270, end: 512 }], 'bands up to 22050 Hz');
        alike(audio.bandSlices(withValues(top6000, { band_edges_hz: [] })), [{ start: 0, end: 512 }], 'no edges: one band');
        alike(audio.bandSlices(withValues(top6000, { band_edges_hz: [150, 7000] })),
            [{ start: 0, end: 181 }, { start: 181, end: 512 }, { start: 512, end: 513 }], 'an edge above the top leaves an empty band at the end');
        alike(audio.bandSlices(withValues(top6000, { band_edges_hz: [10, 800] })),
            [{ start: 0, end: 1 }, { start: 0, end: 331 }, { start: 331, end: 512 }], 'an edge below 20 Hz: a band of one texel that overlaps the next');
        alike(audio.bandSlices(withValues(top6000, { band_edges_hz: [800, 150] })),
            [{ start: 0, end: 331 }, { start: 331, end: 332 }, { start: 181, end: 512 }], 'edges the wrong way round, as the engine cuts them');
    });

    if (numpy) {
        await group('log axis against numpy', function () {
            AXIS_TOPS.forEach(function (top) {
                const s = withValues(CODE_DEFAULTS, { max_freq_hz: top });
                alike(Array.from(audio.texelBins(s)), numpy.axis[String(top)], 'the bin of every texel, top ' + top);
                alike(audio.bandSlices(s).map(function (b) { return [b.start, b.end]; }), numpy.bands[String(top)], 'the bands, top ' + top);
                const hz = numpy.hz[String(top)];
                let close = hz.length === W;
                for (let i = 0; i < W; i++) { close = close && Math.abs(audio.texelHz(i, s) - hz[i]) <= 1e-12 * hz[i]; }
                check(close, 'the frequency of every texel, top ' + top);
            });
            return 'numpy ' + numpy.numpy;
        });
    } else {
        skip('log axis against numpy', noNumpy);
    }

    await group('transform', function () {
        Object.keys(SIGNALS).forEach(function (name) {
            const sizes = audio.fftMag(SIGNALS[name]);
            check(sizes instanceof Float32Array && sizes.length === 513, name + ': 513 sizes in a Float32Array');
            const slow = slowSizes(SIGNALS[name]);
            const peak = peakOf(slow);
            let worst = 0;
            for (let k = 0; k <= 512; k++) { worst = Math.max(worst, Math.abs(sizes[k] - slow[k]) - 2e-7 * slow[k]); }
            check(worst <= 1e-7 * peak, name + ': matches the slow textbook sum (off by ' + worst + ' with a peak of ' + peak + ')');
            const kept = KEPT_SIZES[name] || {};
            Object.keys(kept).forEach(function (k) {
                near(sizes[k], kept[k], 1e-6 * (kept[k] + peak), name + ', bin ' + k + ' against the kept number');
            });
        });
        const ones = audio.fftMag(new Float32Array(N).fill(1));
        Object.keys(KEPT_ONES).forEach(function (k) { near(ones[k], KEPT_ONES[k], 1e-6 * (KEPT_ONES[k] + 511.5), 'all ones, bin ' + k); });
        // an impulse shows the window itself: every size is the window at that sample
        const window100 = 0.5 - 0.5 * Math.cos(2 * Math.PI * 100 / 1023);
        const impulse = audio.fftMag(SIGNALS['impulse at sample 100']);
        let flat = true;
        for (let k = 0; k <= 512; k++) { flat = flat && Math.abs(impulse[k] - window100) < 1e-7; }
        check(flat, 'an impulse at sample 100 gives the Hann window value there in every bin');
        // The suit keeps its window in single precision, and each sample times the window too.
        // A lone sample shows it: bin 0 is that one product, exactly as it went into the transform.
        function window32(n) { return Math.fround(0.5 - 0.5 * Math.cos(2 * Math.PI * n / (N - 1))); }
        let exact = true;
        for (let n = 0; n < N; n++) {
            const one = new Float32Array(N);
            one[n] = 1;
            exact = exact && audio.fftMag(one)[0] === window32(n);
        }
        check(exact, 'the window is the Hann window of numpy.hanning in single precision, sample for sample');
        const pick = lcg(2024);
        exact = true;
        for (let trial = 0; trial < 300; trial++) {
            const a = Math.floor((pick() + 1) * 511.5);
            const b = (a + 1 + Math.floor((pick() + 1) * 500)) % N;
            const two = new Float32Array(N);
            two[a] = 0.3 + 0.2 * pick();
            two[b] = 0.3 + 0.2 * pick();
            // two lone samples: the sum of two products that were each rounded on their own
            exact = exact && audio.fftMag(two)[0] === Math.fround(Math.fround(two[a] * window32(a)) + Math.fround(two[b] * window32(b)));
        }
        check(exact, 'every sample times the window is rounded to single precision before the transform');
        // a sine in the middle of a bin: half its height times the sum of the window
        near(audio.fftMag(SIGNALS['sine on bin 32'])[32], 0.5 * 511.5 / 2, 1e-3, 'a sine on a bin has the size the window says');
        // twice as loud is twice the size
        const twice = audio.fftMag(SIGNALS['seeded noise'].map(function (v) { return 2 * v; }));
        const once = audio.fftMag(SIGNALS['seeded noise']);
        let doubled = true;
        for (let k = 0; k <= 512; k++) { doubled = doubled && Math.abs(twice[k] - 2 * once[k]) < 1e-5; }
        check(doubled, 'twice as loud gives twice the sizes');
        // what comes in: the newest 1024 samples count, what is missing is silence
        const long = new Float32Array(3000);
        const next = lcg(99);
        for (let i = 0; i < long.length; i++) { long[i] = 0.3 * next(); }
        check(sameSamples(audio.fftMag(long), audio.fftMag(long.subarray(3000 - N))), 'of a longer run only the newest 1024 samples count');
        const short = long.subarray(0, 300);
        const padded = new Float32Array(N);
        padded.set(short, N - 300);
        check(sameSamples(audio.fftMag(short), audio.fftMag(padded)), 'a shorter run is silence at the old end');
        check(sameSamples(audio.fftMag(Array.from(long.subarray(0, N))), audio.fftMag(long.subarray(0, N))), 'a plain array works like a typed one');
        check(peakOf(audio.fftMag(null)) === 0 && peakOf(audio.fftMag([])) === 0 && peakOf(audio.fftMag(new Float32Array(N))) === 0, 'nothing and silence give zeros');
    });

    if (numpy) {
        await group('transform against numpy', function () {
            let worstPlain = 0;
            let worstExact = 0;
            Object.keys(SIGNALS).forEach(function (name) {
                const sizes = audio.fftMag(SIGNALS[name]);
                const ref = numpy.sizes[name];
                check(!!ref && ref.plain.length === 513, name + ': numpy answered');
                const peak = peakOf(ref.plain);
                // the task's bar: within 1e-3 of numpy, with a floor where numpy itself only holds rounding noise
                ['plain', 'suit'].forEach(function (kind) {
                    let worst = 0;
                    for (let k = 0; k <= 512; k++) {
                        const off = Math.abs(sizes[k] - ref[kind][k]);
                        worst = Math.max(worst, off - 1e-3 * ref[kind][k]);
                        worstPlain = Math.max(worstPlain, off / (ref[kind][k] + 1e-3 * peak));
                    }
                    check(worst <= 1e-6 * peak, name + ': within 1e-3 of numpy (' + kind + '), off by ' + worst);
                });
                // and much closer when numpy is made to work in the same precision
                let worst = 0;
                for (let k = 0; k <= 512; k++) {
                    const off = Math.abs(sizes[k] - ref.suit64[k]);
                    worst = Math.max(worst, off - 2e-7 * ref.suit64[k]);
                    worstExact = Math.max(worstExact, off / (ref.suit64[k] + 1e-3 * peak));
                }
                check(worst <= 1e-7 * peak, name + ': within single precision rounding of numpy in double precision, off by ' + worst);
            });
            // numpy's own window in single precision, read back through lone samples
            const window = floatsOf(numpy.window);
            let equal = 0;
            let worstWindow = 0;
            for (let n = 0; n < N; n++) {
                const one = new Float32Array(N);
                one[n] = 1;
                const mine = audio.fftMag(one)[0];
                if (mine === window[n]) { equal += 1; }
                worstWindow = Math.max(worstWindow, Math.abs(mine - window[n]));
            }
            check(worstWindow <= 6e-8, 'the window is numpy.hanning(1024) as float32 (' + equal + ' of 1024 samples the same bits)');
            return 'numpy ' + numpy.numpy + ', worst relative gap ' + worstPlain.toExponential(1) + ', same precision ' + worstExact.toExponential(1)
                + ', window ' + equal + ' of 1024 samples bit for bit';
        });
    } else {
        skip('transform against numpy', noNumpy);
    }

    await group('chain against kept numbers', function () {
        const frames = roomFrames();
        KEPT_CHAIN.forEach(function (kept) {
            const spectrum = new audio.Spectrum(kept.settings);
            for (let f = 0; f < 10; f++) {
                const texture = spectrum.process(frames.subarray(f * N, (f + 1) * N));
                const want = kept.steps[f + 1];
                if (!want) { continue; }
                near(sumOf(texture, 0, W), want.sum, 2e-4, kept.name + ', step ' + (f + 1) + ', sum of the spectrum row');
                Object.keys(want.texels).forEach(function (i) {
                    near(texture[i], want.texels[i], 2e-6, kept.name + ', step ' + (f + 1) + ', texel ' + i);
                });
                near(sumOf(texture, W, 2 * W), KEPT_WAVE[f + 1].sum, 2e-4, kept.name + ', step ' + (f + 1) + ', sum of the waveform row');
                Object.keys(KEPT_WAVE[f + 1].texels).forEach(function (i) {
                    near(texture[i], KEPT_WAVE[f + 1].texels[i], 2e-6, kept.name + ', step ' + (f + 1) + ', waveform texel ' + i);
                });
            }
            (kept.peaks || []).forEach(function (p, b) { near(spectrum.peaks[b], p, 2e-6, kept.name + ', what band ' + b + ' has learnt'); });
        });
    });

    if (numpy) {
        await group('chain against the numpy reference', function () {
            const major = parseInt(numpy.numpy.split('.')[0], 10);
            // numpy 2 keeps single precision where the engine does. Older ones widen a few
            // steps to double, which shows in the seventh digit.
            const tight = major >= 2 ? 1e-6 : 1e-5;
            const loose = 5e-5;
            let worstTight = 0;
            let worstLoose = 0;
            frameSets.forEach(function (set) {
                CHAIN_CASES.forEach(function (c) {
                    [true, false].forEach(function (exact) {
                        const name = set[0] + ' | ' + c.name + ' | ' + (exact ? 'exact' : 'plain');
                        const ref = numpy.runs[name];
                        check(Array.isArray(ref) && ref.length === 10, name + ': numpy answered');
                        const spectrum = new audio.Spectrum(c.settings);
                        for (let f = 0; f < 10; f++) {
                            const texture = spectrum.process(set[1].subarray(f * N, (f + 1) * N));
                            const want = floatsOf(ref[f]);
                            const gapSpectrum = biggestGap(texture, want, 0, W);
                            const gapWave = biggestGap(texture, want, W, 2 * W);
                            if (exact) { worstTight = Math.max(worstTight, gapSpectrum); } else { worstLoose = Math.max(worstLoose, gapSpectrum); }
                            if (f === 0 || f === 1 || f === 9) {
                                check(gapSpectrum <= (exact ? tight : loose), name + ', step ' + (f + 1) + ': the 512 spectrum texels, worst gap ' + gapSpectrum);
                                check(gapWave <= 1e-7, name + ', step ' + (f + 1) + ': the 512 waveform texels, worst gap ' + gapWave);
                            } else if (!(gapSpectrum <= (exact ? tight : loose)) || !(gapWave <= 1e-7)) {
                                assert.fail(name + ', step ' + (f + 1) + ': gaps ' + gapSpectrum + ' and ' + gapWave);
                            }
                        }
                    });
                });
            });
            return 'numpy ' + numpy.numpy + ', worst gap ' + worstTight.toExponential(1) + ' with the transform in double precision, '
                + worstLoose.toExponential(1) + ' as numpy runs it';
        });
    } else {
        skip('chain against the numpy reference', noNumpy);
    }

    await group('spectrum object', function () {
        // a sine in the middle of bin 32, of a height that gives `value` after the division by ref_level (50)
        function tone(value) {
            const height = value * 50 / (511.5 / 2);
            return signal(function (i) { return height * Math.sin(2 * Math.PI * 32 * i / N); });
        }
        const plain = withValues(SUIT_NOW, { smooth_factor: 0.0, min_gain: 1.0 });
        const bins = audio.texelBins(plain);
        const texel32 = Array.from(bins).indexOf(32);
        check(texel32 > 331, 'bin 32 sits in the top band (texel ' + texel32 + ')');

        // how it starts
        let spectrum = new audio.Spectrum(SUIT_NOW);
        const texture = spectrum.texture;
        check(texture instanceof Float32Array && texture.length === 1024, 'the texture is 1024 floats');
        check(peakOf(texture.subarray(0, W)) === 0, 'the spectrum row starts at 0');
        check(texture.subarray(W).every(function (v) { return v === 0.5; }), 'the waveform row starts at 0.5');
        alike(spectrum.settings, SUIT_NOW, 'it keeps its settings');
        alike(new audio.Spectrum().settings, CODE_DEFAULTS, 'no settings means the defaults');
        same(spectrum.process(null), texture, 'process hands back the texture');
        same(spectrum.texture, texture, 'and it is the same array every time');
        check(peakOf(texture.subarray(0, W)) === 0 && texture.subarray(W).every(function (v) { return v === 0.5; }), 'nothing coming in is silence');

        // the waveform row: the newest 512 samples from -1..1 to 0..1, clipped
        const wave = new Float32Array(N).fill(0.3);
        for (let i = 0; i < W; i++) { wave[W + i] = -1.5 + 3 * i / (W - 1); }
        spectrum.process(wave);
        let right = true;
        for (let i = 0; i < W; i++) {
            const want = Math.min(1, Math.max(0, Math.fround(Math.fround(wave[W + i] + 1) * 0.5)));
            right = right && texture[W + i] === want;
        }
        check(right, 'the waveform row is (sample + 1) / 2, clipped to 0..1');
        same(texture[W], 0, 'a sample of -1.5 clips to 0');
        same(texture[2 * W - 1], 1, 'a sample of 1.5 clips to 1');

        // the size of things: a sine of known height lands where the formulas say
        spectrum = new audio.Spectrum(plain);
        spectrum.process(tone(0.25));
        near(spectrum.texture[texel32], 0.25, 2e-5, 'size / ref_level with a gain of 1');
        spectrum = new audio.Spectrum(withValues(plain, { min_gain: 3.0 }));
        spectrum.process(tone(0.25));
        near(spectrum.texture[texel32], 0.75, 6e-5, 'the fixed gain multiplies');
        spectrum.process(tone(0.5));
        same(spectrum.texture[texel32], 1, 'and the result is clipped at 1');
        spectrum = new audio.Spectrum(withValues(plain, { ref_level: 25.0 }));
        spectrum.process(tone(0.25));
        near(spectrum.texture[texel32], 0.5, 4e-5, 'half the ref_level doubles it');

        // smoothing: out = out * k + new * (1 - k)
        spectrum = new audio.Spectrum(withValues(plain, { smooth_factor: 0.4 }));
        const steady = tone(0.5);
        spectrum.process(steady);
        near(spectrum.texture[texel32], 0.5 * 0.6, 4e-5, 'smoothing, first step');
        spectrum.process(steady);
        near(spectrum.texture[texel32], 0.5 * (1 - 0.16), 4e-5, 'smoothing, second step');
        spectrum.process(steady);
        near(spectrum.texture[texel32], 0.5 * (1 - 0.064), 4e-5, 'smoothing, third step');
        spectrum.process(null);
        near(spectrum.texture[texel32], 0.5 * (1 - 0.064) * 0.4, 4e-5, 'and it fades by the same factor in silence');

        // the noise filter learns what is always there and takes it away
        const filtered = withValues(plain, { noise_filter: true });
        spectrum = new audio.Spectrum(filtered);
        spectrum.process(tone(0.25));
        check(peakOf(spectrum.texture.subarray(0, W)) === 0, 'noise filter: the first frame is the floor, so nothing is left of it');
        spectrum.process(tone(0.5));
        near(spectrum.texture[texel32], 0.5 - (0.99 * 0.25 + 0.01 * 0.5), 4e-5, 'noise filter: what stands out above the slow floor');
        for (let i = 0; i < 1500; i++) { spectrum.process(tone(0.5)); }
        // single precision stops the floor a hair short of the sound, on the suit as well
        near(spectrum.texture[texel32], 0, 1e-5, 'noise filter: a sound that never changes fades away');

        // automatic gain: each band follows its loudest value and brings it up to 1
        const auto = withValues(CODE_DEFAULTS, { noise_filter: false, smooth_factor: 0.0 });
        spectrum = new audio.Spectrum(auto);
        same(spectrum.peaks.length, 3, 'three bands, three followers');
        spectrum.process(tone(3.0));
        near(spectrum.peaks[2], 0.4 * 0.5, 1e-6, 'one loud frame pulls the follower up by max_peak_jump at most (times the attack)');
        spectrum = new audio.Spectrum(auto);
        for (let i = 0; i < 80; i++) { spectrum.process(tone(0.3)); }
        near(spectrum.peaks[2], 0.3, 1e-4, 'the follower settles on the loudest value of its band');
        near(spectrum.texture[texel32], 1.0, 1e-3, 'and the gain brings that value to 1');
        check(spectrum.peaks[0] < 0.02 && spectrum.peaks[1] < 0.02, 'the bands with nothing in them stay below the gate');
        spectrum.process(null);
        near(spectrum.peaks[2], 0.3 * 0.85, 1e-4, 'in silence the follower lets go at the release speed');
        spectrum = new audio.Spectrum(auto);
        for (let i = 0; i < 80; i++) { spectrum.process(tone(0.1)); }
        near(spectrum.texture[texel32], 0.5, 1e-3, 'the gain stops at max_gain (5)');
        spectrum = new audio.Spectrum(auto);
        for (let i = 0; i < 80; i++) { spectrum.process(tone(0.01)); }
        near(spectrum.texture[texel32], 0.01, 1e-5, 'below the noise gate a band only gets min_gain (1)');
        // the suit's numbers with the automatic gain on: min_gain 10 is above max_gain 5
        spectrum = new audio.Spectrum(withValues(SUIT_NOW, { auto_gain: true, smooth_factor: 0.0 }));
        for (let i = 0; i < 80; i++) { spectrum.process(tone(0.01)); }
        near(spectrum.texture[texel32], 0.1, 1e-4, 'min_gain above max_gain: 10 below the gate');
        for (let i = 0; i < 80; i++) { spectrum.process(tone(0.1)); }
        near(spectrum.texture[texel32], 0.5, 1e-3, 'min_gain above max_gain: 5 above the gate, the upper limit wins');

        // reset: back to how it started, and the same sound then gives the same picture
        const frames = roomFrames();
        function run(s, count) {
            for (let f = 0; f < count; f++) { s.process(frames.subarray(f * N, (f + 1) * N)); }
            return Float32Array.from(s.texture);
        }
        spectrum = new audio.Spectrum(CODE_DEFAULTS);
        const first = run(spectrum, 10);
        spectrum.reset();
        check(peakOf(spectrum.texture.subarray(0, W)) === 0 && spectrum.texture.subarray(W).every(function (v) { return v === 0.5; }), 'reset clears the texture');
        check(peakOf(spectrum.peaks) === 0, 'reset forgets what the bands learnt');
        check(sameSamples(run(spectrum, 10), first), 'after reset the same frames give the same texture, bit for bit');
        check(sameSamples(run(new audio.Spectrum(CODE_DEFAULTS), 10), first), 'and so does a new object');

        // new settings while it runs
        spectrum = new audio.Spectrum(plain);
        spectrum.process(tone(0.2));
        const before = Float32Array.from(spectrum.texture);
        spectrum.setSettings(withValues(plain, { min_gain: 2.0, smooth_factor: 0.5 }));
        check(sameSamples(spectrum.texture, before), 'a new gain or smoothing leaves the picture alone');
        spectrum.process(tone(0.2));
        near(spectrum.texture[texel32], 0.2 * 0.5 + 0.4 * 0.5, 4e-5, 'and counts from the next step on');
        spectrum.setSettings(withValues(plain, { max_freq_hz: 22050.0 }));
        check(peakOf(spectrum.texture.subarray(0, W)) === 0, 'a new frequency axis starts the spectrum from scratch');
        same(spectrum.settings.max_freq_hz, 22050, 'the new settings are kept');
        spectrum = new audio.Spectrum(auto);
        for (let i = 0; i < 5; i++) { spectrum.process(tone(0.3)); }
        spectrum.setSettings(withValues(auto, { band_edges_hz: [100, 400, 1600] }));
        same(spectrum.peaks.length, 4, 'new bands, new followers');
        check(peakOf(spectrum.peaks) === 0, 'that start from nothing');
        spectrum = new audio.Spectrum(filtered);
        spectrum.process(tone(0.1));
        spectrum.setSettings(plain);
        spectrum.process(tone(0.25));
        near(spectrum.texture[texel32], 0.25, 2e-5, 'the noise filter switched off: the sound comes through whole');
        spectrum.setSettings(filtered);
        spectrum.process(tone(0.25));
        check(peakOf(spectrum.texture.subarray(0, W)) === 0, 'switched on again: the floor is learnt afresh, from the next frame');
        spectrum.setSettings({ ref_level: 'loud' });
        alike(spectrum.settings, CODE_DEFAULTS, 'setSettings cleans what it is given like settingsFromConfig');

        // what comes in
        spectrum = new audio.Spectrum(SUIT_NOW);
        const other = new audio.Spectrum(SUIT_NOW);
        const long = new Float32Array(2500);
        const next = lcg(4242);
        for (let i = 0; i < long.length; i++) { long[i] = 0.05 * next(); }
        check(sameSamples(spectrum.process(long), other.process(long.subarray(2500 - N))), 'of a longer run only the newest 1024 samples count');
        check(sameSamples(spectrum.process(Array.from(long.subarray(0, N))), other.process(long.subarray(0, N))), 'a plain array works too');
        const padded = new Float32Array(N);
        padded.set(long.subarray(0, 512), 512);
        check(sameSamples(spectrum.process(long.subarray(0, 512)), other.process(padded)), 'a shorter run is silence at the old end');
    });

    await group('timing of the looks', function () {
        const music = audio.makeTestMusic({ bpm: 120 });
        const loop = music.samples;
        // A fresh source for every run. With step number j at j / 60 seconds, the number of
        // whole blocks of 1024 samples that have come in is floor(j * 735 / 1024), in whole numbers.
        function blocksBy(step) { return Math.floor(step * 735 / 1024); }
        function player() {
            const src = audio.createSource();
            src.setMode('music');
            return src;
        }
        function watch(src, seen) {
            return function (t) {
                const block = src.read(t);
                seen.push({ t: t, block: Float32Array.from(block) });
                return block;
            };
        }

        // 60 frames a second for ten seconds: one look per frame
        let src = player();
        let spectrum = new audio.Spectrum(SUIT_NOW);
        const replay = new audio.Spectrum(SUIT_NOW);
        let seen = [];
        let counts = [];
        for (let frame = 0; frame < 600; frame++) { counts.push(spectrum.advance(frame / 60, watch(src, seen))); }
        check(counts.every(function (c) { return c === 1; }), '60 frames a second: exactly one look per call');
        same(seen.length, 600, 'ten seconds are 600 looks');
        check(seen.every(function (s, j) { return Math.abs(s.t - j / 60) < 1e-9; }), 'look number j reads at j / 60 seconds');
        let rightBlocks = true;
        let repeats = 0;
        let jumps = 0;
        seen.forEach(function (s, j) {
            const k = blocksBy(j);
            rightBlocks = rightBlocks && sameSamples(s.block, loopPart(loop, (k - 1) * N));
            if (j > 0 && k === blocksBy(j - 1)) { repeats += 1; }
            if (j > 0 && k > blocksBy(j - 1) + 1) { jumps += 1; }
            replay.process(s.block);
        });
        check(rightBlocks, 'every look sees the newest whole block of 1024 samples that ended at or before its time');
        same(blocksBy(599), 429, 'in ten seconds 430 blocks come by (0 to 429)');
        same(repeats, 600 - 430, 'so 170 looks see the same samples as the look before');
        same(jumps, 0, 'and no block is ever skipped at 60 looks a second');
        check(sameSamples(seen[0].block, seen[1].block) && !sameSamples(seen[1].block, seen[2].block), 'looks 0 and 1 share a block, look 2 has the next one');
        check(sameSamples(spectrum.texture, replay.texture), 'advance leaves the texture that the same blocks give through process');

        // 30 frames a second: two looks per frame, each at its own time
        src = player();
        spectrum = new audio.Spectrum(SUIT_NOW);
        seen = [];
        counts = [];
        for (let frame = 0; frame < 300; frame++) { counts.push(spectrum.advance(frame / 30, watch(src, seen))); }
        same(counts[0], 1, '30 frames a second: the first call runs one look');
        check(counts.slice(1).every(function (c) { return c === 2; }), 'then two looks per call');
        check(seen.every(function (s, j) { return Math.abs(s.t - j / 60) < 1e-9 && sameSamples(s.block, loopPart(loop, (blocksBy(j) - 1) * N)); }),
            'and they read at the same times and see the same blocks as at 60 frames a second');
        check(sameSamples(spectrum.texture.subarray(0, W), replay.texture.subarray(0, W)) === false, 'one look short of ten seconds: not the same picture yet');
        spectrum.advance(599 / 60, watch(src, seen));
        check(sameSamples(spectrum.texture, replay.texture), 'the frame rate of the page does not change the picture');

        // 144 frames a second: most calls have nothing to do
        src = player();
        spectrum = new audio.Spectrum(SUIT_NOW);
        seen = [];
        counts = [];
        for (let frame = 0; frame <= 1438; frame++) { counts.push(spectrum.advance(frame / 144, watch(src, seen))); }
        check(counts.every(function (c) { return c === 0 || c === 1; }), '144 frames a second: no call runs more than one look');
        same(seen.length, 600, 'and it is still 60 looks a second');
        check(sameSamples(spectrum.texture, replay.texture), 'with the same picture at the end');

        // frames of any length, as a real page has them
        src = player();
        spectrum = new audio.Spectrum(SUIT_NOW);
        seen = [];
        const jitter = lcg(31337);
        let now = 0;
        let ran = spectrum.advance(now, watch(src, seen));
        while (now < 599 / 60) {
            now = Math.min(599 / 60, now + 0.004 + 0.018 * (jitter() + 1));
            ran += spectrum.advance(now, watch(src, seen));
        }
        same(ran, 600, 'uneven frames: every look is run once, none is lost');
        check(seen.every(function (s, j) { return Math.abs(s.t - j / 60) < 1e-9; }), 'uneven frames: the looks keep their own times');
        check(sameSamples(spectrum.texture, replay.texture), 'uneven frames: the same picture at the end');

        // a long gap: only the newest 6 looks are run
        spectrum = new audio.Spectrum(SUIT_NOW);
        let times = [];
        const note = function (t) { times.push(t); return null; };
        same(spectrum.advance(0, note), 1, 'the first call runs one look');
        same(spectrum.advance(10, note), 6, 'after ten seconds away only 6 looks are run');
        alike(times.slice(1).map(function (t) { return Math.round(t * 60); }), [595, 596, 597, 598, 599, 600], 'the newest 6, the older ones are dropped');
        same(spectrum.advance(10 + 1 / 60, note), 1, 'then it carries on one by one');
        same(Math.round(times[times.length - 1] * 60), 601, 'from where the clock is');
        spectrum = new audio.Spectrum(SUIT_NOW);
        times = [];
        spectrum.advance(0, note);
        same(spectrum.advance(6 / 60, note), 6, 'six looks behind: all six are run');
        spectrum = new audio.Spectrum(SUIT_NOW);
        times = [];
        spectrum.advance(0, note);
        same(spectrum.advance(7 / 60, note), 6, 'seven looks behind: six are run');
        alike(times.slice(1).map(function (t) { return Math.round(t * 60); }), [2, 3, 4, 5, 6, 7], 'and the oldest is the one dropped');

        // a clock that stands still, goes back, or is no number
        spectrum = new audio.Spectrum(SUIT_NOW);
        spectrum.advance(3, function () { return loopPart(loop, 0); });
        const held = Float32Array.from(spectrum.texture);
        same(spectrum.advance(3, function () { return loopPart(loop, 5000); }), 0, 'a paused clock runs nothing');
        same(spectrum.advance(3 + 1 / 120, function () { return loopPart(loop, 5000); }), 0, 'half a look later: still nothing');
        check(sameSamples(spectrum.texture, held), 'and the texture stays as it was');
        same(spectrum.advance(3 + 1 / 60, function () { return loopPart(loop, 5000); }), 1, 'a full sixtieth later: one look');
        times = [];
        same(spectrum.advance(1, note), 1, 'a clock that went back starts a new beat of looks, with one look');
        near(times[0], 1, 1e-12, 'read at the new time');
        same(spectrum.advance(1 + 2 / 60, note), 2, 'and carries on from there');
        [NaN, Infinity, -Infinity, undefined, null, 'now'].forEach(function (bad) {
            same(spectrum.advance(bad, note), 0, 'a clock value of ' + String(bad) + ' runs nothing');
        });
        // numbers so big that adding 1 to them changes nothing
        [1e17, 1e300, Number.MAX_VALUE].forEach(function (huge) {
            spectrum = new audio.Spectrum(SUIT_NOW);
            spectrum.advance(0, note);
            const count = spectrum.advance(huge, note);
            check(count >= 0 && count <= 6, 'a clock value of ' + huge + ' still ends, with at most 6 looks (' + count + ')');
            same(spectrum.advance(5, note), 1, 'and a sane value after ' + huge + ' starts afresh');
            same(spectrum.advance(5 + 1 / 60, note), 1, 'one look at a time');
        });
        // nothing to read from
        spectrum = new audio.Spectrum(SUIT_NOW);
        spectrum.advance(0, function () { return loopPart(loop, 0); });
        check(peakOf(spectrum.texture.subarray(0, W)) > 0, 'there is a picture');
        same(spectrum.advance(1 / 60), 1, 'no read function at all still runs the look');
        check(spectrum.texture.subarray(W).every(function (v) { return v === 0.5; }), 'as silence');
        spectrum.reset();
        times = [];
        same(spectrum.advance(50, note), 1, 'after reset the next call is a first call again');

        // a clock that counts from 1970, like the page's
        spectrum = new audio.Spectrum(SUIT_NOW);
        times = [];
        const epoch = 1767225600.25;
        ran = 0;
        counts = [];
        for (let frame = 0; frame < 600; frame++) {
            counts.push(spectrum.advance(epoch + frame / 60, note));
            ran += counts[counts.length - 1];
        }
        check(ran === 599 || ran === 600, 'a clock in epoch seconds: 60 looks a second all the same (' + ran + ' in ten seconds)');
        check(counts.every(function (c) { return c >= 0 && c <= 2; }), 'at most a look early or late from rounding');
        check(times.every(function (t, j) { return Math.abs(t - (epoch + j / 60)) < 1e-6; }), 'and the looks sit on their sixtieths');
    });

    await group('sources without a browser', async function () {
        const loop = audio.makeTestMusic({ bpm: 120 }).samples;
        const src = audio.createSource();
        alike(Object.assign({}, src.state), { mode: 'off', error: null, bpm: null, level: 1, volume: 0, file: null, seconds: null }, 'how a source starts');
        same(audio.DEFAULT_LEVEL, 1, 'the samples are handed over as loud as they are');
        same(src.read(10), null, 'off: nothing to read');
        same(src.beatAt(10), null, 'off: no beat');
        let changes = 0;
        const stop = src.on('change', function (state) {
            changes += 1;
            check(state === src.state, 'change comes with the state');
        });

        let state = await src.setMode('music');
        same(state, src.state, 'setMode resolves with the state');
        same(src.state.mode, 'music', 'music mode');
        same(src.state.bpm, 120, 'the music is at 120 to start with');
        same(src.state.error, null, 'no error');
        check(changes === 1, 'one change told');

        // the page clock counts from 1970. The song starts at the first value the source hears.
        const T0 = 1767225600;
        let block = src.read(T0);
        check(block instanceof Float32Array && block.length === 1024, 'read gives 1024 floats');
        check(sameSamples(block, loopPart(loop, -N)), 'before the first block has come in, the buffer holds what came before: the end of the loop');
        check(sameSamples(src.read(T0 + 1023.5 / RATE), loopPart(loop, -N)), 'half a sample before the first block is whole: still the same');
        check(sameSamples(src.read(T0 + 1024.5 / RATE), loopPart(loop, 0)), 'half a sample after: the first block');
        [0.5, 1.0, 3.21, 7.99, 8.0, 8.02, 100.123, 4000.5].forEach(function (t) {
            const whole = t * RATE / N;
            const k = Math.floor(whole);
            check(whole - k > 1e-3 && whole - k < 1 - 1e-3, 'the test time ' + t + ' is not on the edge of a block');
            check(sameSamples(src.read(T0 + t), loopPart(loop, (k - 1) * N)), t + ' s in: the block that ended last (number ' + (k - 1) + '), round the loop if need be');
        });
        check(sameSamples(src.read(T0 - 1), loopPart(loop, (Math.floor(-RATE / N) - 1) * N)), 'a time before the start reads backwards round the loop');
        same(src.read(T0 + 2), src.read(T0 + 3), 'read uses the same array again');
        same(src.read(NaN), null, 'a clock value that is no number reads nothing');

        // how loud the suit hears it
        src.setLevel(0.25);
        same(src.state.level, 0.25, 'setLevel is kept in the state');
        block = src.read(T0 + 3.21);
        const quiet = loopPart(loop, (Math.floor(3.21 * RATE / N) - 1) * N).map(function (v) { return v * 0.25; });
        check(sameSamples(block, quiet), 'a level of 0.25 hands over a quarter of every sample');
        src.setLevel(7);
        same(src.state.level, 1, 'the level stops at 1');
        src.setLevel('loud');
        same(src.state.level, 1, 'no number means the usual level');

        // beats
        same(src.beatAt(T0), 0, 'the song starts at beat 0');
        same(src.beatAt(T0 + 0.5), 1, 'half a second on at 120: beat 1');
        same(src.beatAt(T0 + 8), 16, 'the end of the loop is beat 16');
        same(src.beatAt(T0 + 20), 40, 'and it keeps counting, loop after loop');
        same(src.beatAt(NaN), null, 'no clock, no beat');

        // a new tempo keeps the beat the song is on
        src.setMusic({ bpm: 140 });
        same(src.state.bpm, 140, 'setMusic: the new tempo is in the state');
        near(src.beatAt(T0 + 20), 40, 1e-6, 'setMusic: still on beat 40 at the clock value heard last');
        near(src.beatAt(T0 + 20 + 60 / 140), 41, 1e-6, 'setMusic: one beat takes 60 / 140 seconds now');
        const faster = audio.makeTestMusic({ bpm: 140 });
        const at = (40 * faster.beatSamples + 0.3 * RATE) / N;
        check(sameSamples(src.read(T0 + 20.3), loopPart(faster.samples, (Math.floor(at) - 1) * N)), 'setMusic: read hands over the new loop from that place');
        src.setMusic({ bpm: 500 });
        same(src.state.bpm, 220, 'the tempo stops at 220');
        src.setMusic({ bpm: 1 });
        same(src.state.bpm, 40, 'and at 40');
        src.setMusic({ bpm: 'fast' });
        src.setMusic({});
        src.setMusic(null);
        src.setMusic();
        same(src.state.bpm, 40, 'no number changes nothing');
        src.setMusic({ bpm: 120 });

        // the same mode again changes nothing, another mode and back starts the song again
        const beatNow = src.beatAt(T0 + 30);
        await src.setMode('music');
        same(src.beatAt(T0 + 30), beatNow, 'music picked again: the song carries on');
        src.rewind(T0 + 31);
        same(src.beatAt(T0 + 31), 0, 'rewind makes the song start at the clock value given');
        src.rewind();
        same(src.beatAt(T0 + 40), 0, 'or at the next one that comes by');
        await src.setMode('off');
        same(src.state.mode, 'off', 'off');
        same(src.state.bpm, null, 'off has no tempo');
        same(src.read(T0 + 41), null, 'off reads nothing');
        same(src.beatAt(T0 + 41), null, 'off has no beat');
        await src.setMode('music');
        same(src.beatAt(T0 + 50), 0, 'back to the music: the song starts at its start');
        check(sameSamples(src.read(T0 + 50.5), loopPart(loop, (Math.floor(0.5 * RATE / N) - 1) * N)), 'and read follows');
        await src.setMode('radio');
        same(src.state.mode, 'off', 'a mode nobody knows is off');

        // everything that needs a browser says so in a sentence and throws nothing
        const before = changes;
        state = await src.setMode('mic');
        same(state.mode, 'mic', 'the microphone stays picked');
        same(state.error, sentence('audio.micMissing'), 'no microphone to be had: a sentence says so');
        same(src.read(T0 + 60), null, 'and it reads as silence');
        same(src.beatAt(T0 + 60), null, 'the microphone has no tempo');
        check(changes > before, 'the page is told');
        state = await src.setMode('file');
        same(state.error, sentence('audio.noFile'), 'file mode without a file: a sentence says so');
        same(src.read(T0 + 60), null, 'and it reads as silence');
        state = await src.loadFile({ name: 'song.mp3', size: 1000, arrayBuffer: function () { return Promise.resolve(new ArrayBuffer(1000)); } });
        same(state.error, sentence('audio.noDecode'), 'no way to decode a file: a sentence says so');
        state = await src.loadFile(null);
        same(state.error, sentence('audio.noFile'), 'no file given: a sentence says so');
        state = await src.setMode('music');
        same(state.error, null, 'a mode that works clears the sentence');
        src.setVolume(0.7);
        same(src.state.volume, 0.7, 'the volume is kept');
        same(src.state.error, sentence('audio.noSound'), 'no way to play sound: a sentence says so');
        src.sync(T0 + 61, true);
        src.sync(T0 + 62, false);
        src.sync(NaN, true);
        src.sync(T0 + 63, true, 0.5);
        // the song started again when the music was picked, at the first clock value after that (T0 + 61)
        check(sameSamples(src.read(T0 + 63), loopPart(loop, (Math.floor(2 * RATE / N) - 1) * N)), 'the picture still follows the music');
        src.setVolume(-3);
        same(src.state.volume, 0, 'the volume stops at 0');
        src.setVolume(3);
        same(src.state.volume, 1, 'and at 1');
        src.setVolume('up');
        same(src.state.volume, 0, 'no number is 0');
        ['audio.noSound', 'audio.micMissing', 'audio.micDenied', 'audio.micNone', 'audio.micBusy', 'audio.micFailed', 'audio.micStopped',
            'audio.noFile', 'audio.noDecode', 'audio.fileUnreadable', 'audio.fileTooBig', 'audio.fileEmpty'].forEach(function (key) {
            const text = SM.t(key, { mb: 96 });
            check(typeof text === 'string' && text !== key && text.length > 20 && text.slice(-1) === '.' && text.indexOf('{') < 0,
                key + ' is a full sentence in the string table');
        });

        // listening stops, and so does the source
        const told = changes;
        stop();
        src.setLevel(0.5);
        same(changes, told, 'the function that on() hands back stops the listening');
        const again = function () { changes += 1; };
        src.on('change', again);
        src.setLevel(0.6);
        same(changes, told + 1, 'on');
        src.off('change', again);
        src.setLevel(1);
        same(changes, told + 1, 'off');
        src.dispose();
        src.dispose();
        same(src.state.mode, 'off', 'dispose ends in off');
        same(src.read(T0 + 70), null, 'a source that is gone reads nothing');
        same(src.beatAt(T0 + 70), null, 'and has no beat');
        state = await src.setMode('music');
        same(state.mode, 'off', 'and stays off');
        state = await src.loadFile(new ArrayBuffer(8));
        same(state.error, null, 'and takes no file');
        src.setVolume(1);
        src.setMusic({ bpm: 100 });
        src.setLevel(0.5);
        src.rewind(5);
        src.sync(T0 + 71, true);
        check(true, 'nothing throws after dispose');
    });

    await group('test music', function () {
        const music = audio.makeTestMusic({ bpm: 120 });
        const s = music.samples;
        const L = s.length;
        // the shape of what comes back
        check(s instanceof Float32Array, 'samples are a Float32Array');
        same(music.sampleRate, 44100, 'sampleRate');
        same(music.bpm, 120, 'bpm');
        same(music.bars, 4, 'bars');
        same(music.beats, 16, 'beats');
        same(L, 352800, 'four bars at 120 are 8 seconds of samples');
        same(music.seconds, 8, 'seconds');
        same(music.beatSamples, 22050, 'beatSamples');
        check(sameSamples(audio.makeTestMusic().samples, s) && sameSamples(audio.makeTestMusic({}).samples, s), 'no wishes: 120 and four bars');
        check(sameSamples(audio.makeTestMusic({ bpm: 120, bars: 4 }).samples, s), 'the same wishes give the same samples, every time');
        [[128, 330750], [90, 470400], [174, 243310], [220, 192436]].forEach(function (pair) {
            const m = audio.makeTestMusic({ bpm: pair[0] });
            same(m.samples.length, pair[1], pair[0] + ' bpm: length');
            near(m.seconds, 16 * 60 / pair[0], 0.5 / RATE, pair[0] + ' bpm: 16 beats to within half a sample');
            near(m.beatSamples * 16, m.samples.length, 1e-9, pair[0] + ' bpm: beatSamples');
            near(peakOf(m.samples), 0.8, 1e-6, pair[0] + ' bpm: the loudest sample is 0.8');
        });
        [[1000, 220], [5, 40], ['x', 120], [NaN, 120], [undefined, 120]].forEach(function (pair) {
            same(audio.makeTestMusic({ bpm: pair[0], bars: 1 }).bpm, pair[1], 'bpm ' + String(pair[0]));
        });
        [[1, 1], [2, 2], [8, 8], [0, 1], [100, 16], [2.6, 3], ['x', 4]].forEach(function (pair) {
            const m = audio.makeTestMusic({ bars: pair[0] });
            same(m.bars, pair[1], 'bars ' + String(pair[0]));
            same(m.beats, 4 * pair[1], 'beats for ' + String(pair[0]) + ' bars');
            same(m.samples.length, pair[1] * 88200, 'length for ' + String(pair[0]) + ' bars');
        });

        // loudness: nothing above 1, the peak at 0.8, no number that is not a number
        let peak = 0;
        let sum = 0;
        let fine = true;
        let squares = 0;
        for (let i = 0; i < L; i++) {
            fine = fine && s[i] === s[i] && Math.abs(s[i]) <= 1;
            peak = Math.max(peak, Math.abs(s[i]));
            sum += s[i];
            squares += s[i] * s[i];
        }
        check(fine, 'every sample is a number between -1 and 1');
        near(peak, 0.8, 1e-6, 'the loudest sample is 0.8');
        near(sum / L, 0, 0.005, 'the loop does not sit off centre');
        const rms = Math.sqrt(squares / L);
        check(rms > 0.05 && rms < 0.3, 'it is music, not a click and not a wall of sound (rms ' + rms.toFixed(3) + ')');

        // the seam: the last sample and the first one are neighbours like any other two
        let step = 0;
        for (let i = 1; i < L; i++) { step = Math.max(step, Math.abs(s[i] - s[i - 1])); }
        const seam = Math.abs(s[0] - s[L - 1]);
        check(seam < 0.01, 'the seam: last and first sample ' + seam.toExponential(2) + ' apart');
        check(seam < 0.05 * step, 'the seam is far smaller than the biggest step inside the loop (' + step.toFixed(3) + ')');
        check(Math.abs(s[L - 1] - s[L - 2]) < 0.01 && Math.abs(s[1] - s[0]) < 0.05, 'and the slope carries on through it');
        // Stronger: eight bars are the four bar phrase twice, so the loop joined to itself is
        // sample for sample what the same music sounds like when it simply plays on.
        const twice = audio.makeTestMusic({ bpm: 120, bars: 8 }).samples;
        let joined = twice.length === 2 * L;
        for (let i = 0; i < L && joined; i++) { joined = Math.abs(twice[i] - s[i]) < 1e-6 && Math.abs(twice[L + i] - s[i]) < 1e-6; }
        check(joined, 'the loop played twice is the same as eight bars written out, so the seam is plain music');
        [90, 128, 174, 220].forEach(function (bpm) {
            const m = audio.makeTestMusic({ bpm: bpm }).samples;
            let biggest = 0;
            for (let i = 1; i < m.length; i++) { biggest = Math.max(biggest, Math.abs(m[i] - m[i - 1])); }
            check(Math.abs(m[0] - m[m.length - 1]) < 0.02 && Math.abs(m[0] - m[m.length - 1]) < 0.05 * biggest, bpm + ' bpm: no click at the seam');
        });

        // the kick is strong between 45 and 110 Hz. Beat 4 has the kick to itself for a while.
        const kickStart = 4 * music.beatSamples;
        const kickLength = Math.floor(0.45 * music.beatSamples);
        const low = shareBetween(s, kickStart, kickLength, 45, 110);
        check(low > 0.85, 'the kick: ' + (100 * low).toFixed(1) + ' % of it lies between 45 and 110 Hz');
        check(shareBetween(s, kickStart, kickLength, 0, 45) < 0.05, 'next to nothing of it below 45 Hz');
        check(shareBetween(s, kickStart, kickLength, 150, 1000) < 0.1, 'and little above 150 Hz');
        const kickPeak = peakOf(s.subarray(kickStart, kickStart + kickLength));
        let between = 0;
        for (let beat = 0; beat < 16; beat++) {
            between = Math.max(between, peakOf(s.subarray(Math.round((beat + 0.5) * music.beatSamples), Math.round((beat + 0.95) * music.beatSamples))));
        }
        check(kickPeak > 0.5, 'the kick alone reaches ' + kickPeak.toFixed(2) + ' of full scale');
        check(kickPeak > 1.1 * between, 'which is louder than anything between the beats (' + between.toFixed(2) + ')');

        // who plays when. Every number is how much there is in a band right at a spot.
        [90, 120, 174].forEach(function (bpm) {
            const m = bpm === 120 ? music : audio.makeTestMusic({ bpm: bpm });
            let kicks = true;
            let hats = true;
            let basses = true;
            for (let beat = 0; beat < 16; beat++) {
                // 43 to 172 Hz, right after the beat against right before it
                kicks = kicks && loudness(m, beat, 0.005, 1, 3) > 1000 * loudness(m, beat, -0.03, 1, 3);
                // above 6 kHz on the off beat
                hats = hats && loudness(m, beat + 0.5, 0, 140, 512) > 20 * loudness(m, beat + 0.5, -0.03, 140, 512);
                // 172 to 345 Hz on the off beat, under the lowest note of the lead
                basses = basses && loudness(m, beat + 0.5, 0.01, 4, 7) > 100 * loudness(m, beat + 0.5, -0.03, 4, 7);
            }
            check(kicks, bpm + ' bpm: a kick on every beat');
            check(hats, bpm + ' bpm: a closed hat on every off beat');
            check(basses, bpm + ' bpm: a bass note on every off beat');
            // claps: 690 to 2500 Hz, 30 ms after the beat. The two bars without the lead show
            // them cleanly, in the other two the lead plays in the same band.
            let claps = true;
            for (let bar = 0; bar < 2; bar++) {
                const quietBeats = Math.max(loudness(m, bar * 4, 0.03, 16, 58), loudness(m, bar * 4 + 2, 0.03, 16, 58));
                claps = claps && loudness(m, bar * 4 + 1, 0.03, 16, 58) > 100 * quietBeats && loudness(m, bar * 4 + 3, 0.03, 16, 58) > 100 * quietBeats;
            }
            check(claps, bpm + ' bpm: a clap on beats 2 and 4 of a bar and not on 1 and 3');
            // the lead: 390 to 3500 Hz at its second note, three sixteenths into the bar
            const leads = [0, 1, 2, 3].map(function (bar) { return loudness(m, bar * 4 + 0.75, 0.005, 9, 81); });
            check(Math.min(leads[2], leads[3]) > 100 * Math.max(leads[0], leads[1]), bpm + ' bpm: the lead plays in the second half of the phrase only');
        });
        // the bass line moves: its first overtone is not the same in every bar
        function bassPeak(bar) {
            const sizes = audio.fftMag(loopPart(s, Math.round((bar * 4 + 0.5) * music.beatSamples + 0.01 * RATE)));
            let best = 3;
            for (let k = 3; k <= 7; k++) { if (sizes[k] > sizes[best]) { best = k; } }
            return best;
        }
        check(new Set([0, 1, 2, 3].map(bassPeak)).size >= 2, 'the bass line changes its note from bar to bar');
        // a short loop keeps the end of the phrase, where the lead is
        const one = audio.makeTestMusic({ bpm: 120, bars: 1 });
        check(loudness(one, 0.75, 0.005, 9, 81) > 100 * loudness(music, 0.75, 0.005, 9, 81), 'one bar alone still has the lead in it');
    });

    await group('the low sounds pulse on every beat', function () {
        let note = '';
        [[90, 1], [120, 1], [128, 1], [150, 1], [174, 1], [120, 0.1]].forEach(function (pair) {
            const beats = pulseOfTheLoop(pair[0], pair[1], SUIT_NOW);
            same(beats.length, 16, pair[0] + ' bpm: 16 beats measured');
            let worst = Infinity;
            let weakest = Infinity;
            beats.forEach(function (b) {
                worst = Math.min(worst, b.after / Math.max(b.before, 1e-9));
                weakest = Math.min(weakest, b.after);
            });
            const label = pair[0] + ' bpm at level ' + pair[1] + ', the suit today';
            check(worst >= 3, label + ': right after every kick the low sounds are at least 3 times what they are just before the next (worst ' + worst.toFixed(1) + ' times)');
            check(weakest >= 0.5, label + ': and they reach at least 0.5 (weakest kick ' + weakest.toFixed(3) + ')');
            if (pair[0] === 120 && pair[1] === 1) { note = 'at 120 bpm the weakest kick reaches ' + weakest.toFixed(2) + ', ' + worst.toFixed(0) + ' times the value before the next'; }
        });
        // the other two sets of values a suit may run with
        [['the code defaults', CODE_DEFAULTS], ['the public config', { ref_level: 50.0, noise_filter: false, auto_gain: true, min_gain: 1.0, max_gain: 5.0, peak_attack: 0.2, peak_release: 0.3 }]].forEach(function (pair) {
            const beats = pulseOfTheLoop(120, 1, pair[1]);
            let worst = Infinity;
            beats.forEach(function (b) { worst = Math.min(worst, b.after / Math.max(b.before, 1e-9)); });
            check(worst >= 3, '120 bpm, ' + pair[0] + ': the pulse is there too (worst ' + worst.toFixed(1) + ' times)');
        });
        return note;
    });

    await group('speakers', async function () {
        const loop = audio.makeTestMusic({ bpm: 120 });
        const T0 = 5000;
        let fake = fakeAudio({});
        let doc = fakeDocument();
        let src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: doc });
        await src.setMode('music');
        src.sync(T0, true);
        src.sync(T0 + 0.1, true);
        same(fake.made.length, 0, 'the page starts muted: nothing to play with is even made');
        src.setVolume(0);
        same(fake.made.length, 0, 'a volume of 0 changes nothing about that');
        src.setVolume(0.5);
        same(fake.made.length, 1, 'the volume goes up: one context');
        const ctx = fake.made[0];
        same(ctx.asked.sampleRate, 44100, 'a context of 44100 Hz is asked for');
        same(ctx.gains[0].gain.value, 0.5, 'the volume sits on its own gain');
        same(ctx.gains[0].to[0], ctx.destination, 'that leads to the speakers');
        same(ctx.players.length, 0, 'the volume alone starts nothing');
        same(src.state.error, null, 'no error');

        // playing begins: at the place in the loop the clock says
        src.sync(T0 + 0.5, true);
        same(ctx.players.length, 1, 'playing begins');
        let node = ctx.players[0];
        same(node.starts.length, 1, 'one start');
        same(node.starts[0].when, 0, 'right away');
        near(node.starts[0].offset, 0.5, 1e-9, 'half a second into the loop');
        same(node.loop, true, 'it loops');
        same(node.playbackRate.value, 1, 'at normal speed');
        same(node.buffer.sampleRate, 44100, 'the buffer is at 44100 Hz');
        same(node.buffer.numberOfChannels, 1, 'mono');
        check(sameSamples(node.buffer.data, loop.samples), 'and holds the loop');
        same(node.to[0], ctx.gains[1], 'it runs through a gain of its own');
        same(ctx.gains[1].to[0], ctx.gains[0], 'into the volume');
        alike(ctx.gains[1].gain.log, [['set', 0, 0], ['ramp', 1, 0.012]], 'and fades in over 12 ms so the start does not click');

        // in step, a bit off, too far off. The clock of the sound card moves on between the looks.
        ctx.currentTime = 1.0;
        src.sync(T0 + 1.5, true);
        same(ctx.players.length, 1, 'in step: left alone');
        ctx.currentTime = 2.0;
        src.sync(T0 + 2.55, true);
        same(ctx.players.length, 1, 'the page 50 ms ahead: left alone');
        ctx.currentTime = 2.1;
        src.sync(T0 + 2.55, true);
        same(ctx.players.length, 1, 'the page 50 ms behind: left alone');
        ctx.currentTime = 2.2;
        src.sync(T0 + 2.759, true);
        same(ctx.players.length, 1, '59 ms: left alone');
        ctx.currentTime = 2.3;
        src.sync(T0 + 2.861, true);
        same(ctx.players.length, 2, '61 ms ahead: started again');
        same(node.stops.length, 1, 'the old one is stopped');
        near(node.stops[0], 2.3 + 0.012 + 0.005, 1e-9, 'after a fade of 12 ms');
        node = ctx.players[1];
        near(node.starts[0].offset, 2.861, 1e-9, 'the new one starts where the clock is');
        same(node.buffer, ctx.players[0].buffer, 'with the same buffer, it is not copied again');
        ctx.currentTime = 3.0;
        src.sync(T0 + 3.49, true);
        same(ctx.players.length, 3, '71 ms behind: started again');
        node = ctx.players[2];
        near(node.starts[0].offset, 3.49, 1e-9, 'where the clock is');

        // the clock is paused, then runs again
        src.sync(T0 + 3.49, false);
        same(node.stops.length, 1, 'a paused clock stops the sound');
        src.sync(T0 + 3.49, false);
        same(node.stops.length, 1, 'once');
        same(ctx.players.length, 3, 'and nothing new starts');
        ctx.currentTime = 9.0;
        src.sync(T0 + 3.5, true);
        same(ctx.players.length, 4, 'the clock runs again: a new start');
        node = ctx.players[3];
        near(node.starts[0].offset, 3.5, 1e-9, 'at the place the clock is at');

        // round the loop (8 seconds long)
        ctx.currentTime = 9.0 + 4.49;
        src.sync(T0 + 8.01, true);
        same(ctx.players.length, 4, 'across the seam of the loop 20 ms the short way round is no jump');
        ctx.currentTime += 800;
        src.sync(T0 + 808.0, true);
        same(ctx.players.length, 4, 'a hundred loops later: still in step');
        ctx.currentTime += 4;
        src.sync(T0 + 808.0, true);
        same(ctx.players.length, 5, 'half a loop apart: started again');
        near(ctx.players[4].starts[0].offset, 0, 1e-9, 'at the start of the loop');

        // volume
        src.setVolume(0);
        same(ctx.players[4].stops.length, 1, 'a volume of 0 stops it');
        same(ctx.gains[0].gain.value, 0, 'and closes the gain');
        src.sync(T0 + 808.1, true);
        same(ctx.players.length, 5, 'nothing starts while it is 0');
        src.setVolume(0.25);
        same(ctx.gains[0].gain.value, 0.25, 'the volume goes up again');
        same(fake.made.length, 1, 'with the context it already had');
        src.sync(T0 + 808.25, true);
        same(ctx.players.length, 6, 'and the next frame starts the sound');
        near(ctx.players[5].starts[0].offset, 0.25, 1e-9, 'in the right place');

        // slow motion: the speed of the clock as third argument
        ctx.currentTime = 2000;
        src.sync(T0 + 809, true, 0.5);
        same(ctx.players.length, 7, 'another speed: a new start');
        node = ctx.players[6];
        same(node.playbackRate.value, 0.5, 'at half speed');
        near(node.starts[0].offset, 1, 1e-9, 'where the clock is');
        ctx.currentTime = 2002;
        src.sync(T0 + 810, true, 0.5);
        same(ctx.players.length, 7, 'two seconds of sound for one second of clock: in step');
        src.sync(T0 + 810, true);
        same(ctx.players.length, 8, 'back to normal speed: a new start');
        same(ctx.players[7].playbackRate.value, 1, 'at normal speed');

        // a new tempo, another mode
        src.setMusic({ bpm: 140 });
        const position = src.beatAt(T0 + 810);
        src.sync(T0 + 810, true);
        same(ctx.players.length, 9, 'a new tempo: the new loop is started');
        node = ctx.players[8];
        same(node.buffer.length, audio.makeTestMusic({ bpm: 140 }).samples.length, 'with a buffer of the new loop');
        near(node.starts[0].offset, mod(position * 60 / 140, 16 * 60 / 140), 1e-6, 'on the beat the song was on');
        await src.setMode('off');
        same(node.stops.length, 1, 'another mode stops the sound');
        src.sync(T0 + 811, true);
        same(ctx.players.length, 9, 'off plays nothing');
        await src.setMode('music');
        src.sync(T0 + 812, true);
        same(ctx.players.length, 10, 'back to the music');
        near(ctx.players[9].starts[0].offset, 0, 1e-9, 'which starts at its start');

        // a tab in the background
        doc.hidden = true;
        doc.fire('visibilitychange');
        same(ctx.players[9].stops.length, 1, 'a hidden tab stops the sound by itself');
        src.sync(T0 + 813, true);
        same(ctx.players.length, 10, 'and starts nothing');
        doc.hidden = false;
        doc.fire('visibilitychange');
        src.sync(T0 + 814, true);
        same(ctx.players.length, 11, 'back in front: the sound is there again');

        // the end
        same(doc.listening(), 4, 'it listens to the page while it lives');
        src.dispose();
        same(ctx.players[10].stops.length, 1, 'dispose stops the sound');
        same(ctx.closed, 1, 'closes the context');
        same(doc.listening(), 0, 'and stops listening to the page');
        src.sync(T0 + 815, true);
        src.setVolume(1);
        same(ctx.players.length, 11, 'nothing starts after that');
        same(fake.made.length, 1, 'and nothing new is made');

        // a browser that keeps the page silent until a click
        fake = fakeAudio({ asleep: true, stayAsleep: true });
        doc = fakeDocument();
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: doc });
        await src.setMode('music');
        src.setVolume(0.8);
        const sleepy = fake.made[0];
        same(sleepy.resumed, 1, 'setVolume asks the context to wake up');
        src.sync(T0, true);
        src.sync(T0 + 1, true);
        same(sleepy.players.length, 0, 'while it sleeps nothing is started');
        same(sleepy.resumed, 1, 'and it is not nagged on every frame');
        doc.fire('pointerdown');
        same(sleepy.resumed, 2, 'a click asks again');
        doc.fire('keydown');
        doc.fire('pointerup');
        same(sleepy.resumed, 4, 'so does a key or a finger that lifts');
        sleepy.state = 'running';
        doc.fire('pointerdown');
        same(sleepy.resumed, 4, 'a context that runs is left alone');
        src.sync(T0 + 2, true);
        same(sleepy.players.length, 1, 'awake: the sound starts');
        near(sleepy.players[0].starts[0].offset, 2, 1e-9, 'where the clock is by now');
        sleepy.state = 'suspended';
        src.sync(T0 + 2.5, true);
        same(sleepy.players[0].stops.length, 1, 'asleep again: stopped');
        src.dispose();

        // A sound card that takes its time to start (a real browser showed 1.8 seconds):
        // the context says it runs, but its clock stands still.
        fake = fakeAudio({});
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(0.5);
        const slow = fake.made[0];
        for (let frame = 0; frame < 120; frame++) { src.sync(T0 + frame / 60, true); }
        same(slow.players.length, 1, 'two seconds of frames while the clock of the sound card stands still: one start and no more');
        near(slow.players[0].starts[0].offset, 0, 1e-9, 'at the place the page clock was at');
        slow.currentTime = 0.005;
        src.sync(T0 + 2, true);
        same(slow.players.length, 2, 'the clock moves at last: the sound is put right, once');
        near(slow.players[1].starts[0].offset, 2, 1e-9, 'at the place the page clock is at by now');
        for (let frame = 1; frame <= 120; frame++) {
            slow.currentTime = 0.005 + frame / 60;
            src.sync(T0 + 2 + frame / 60, true);
        }
        same(slow.players.length, 2, 'and from there on it stays in step');
        for (let frame = 0; frame < 60; frame++) { src.sync(T0 + 4 + frame / 60, true); }
        same(slow.players.length, 2, 'a sound card that gets stuck in the middle of a song is left alone while it is stuck');
        slow.currentTime += 0.01;
        src.sync(T0 + 5, true);
        same(slow.players.length, 3, 'and the sound is put right when it moves again');
        near(slow.players[2].starts[0].offset, 5, 1e-9, 'at the place the page clock is at');
        // the same after a pause: a start is not judged before the clock of the sound card has moved
        src.sync(T0 + 5.5, false);
        slow.currentTime += 1;
        src.sync(T0 + 6, true);
        same(slow.players.length, 4, 'after a pause the sound starts again');
        src.sync(T0 + 6.5, true);
        same(slow.players.length, 4, 'and is left alone while the clock of the sound card has not moved since');
        slow.currentTime += 0.5;
        src.sync(T0 + 6.5, true);
        same(slow.players.length, 4, 'in step once it has');
        src.dispose();

        // the browser says how long the sound takes to reach the ear
        fake = fakeAudio({ latency: 0.02 });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(1);
        src.sync(T0, true);
        near(fake.made[0].players[0].starts[0].offset, 0.02, 1e-9, 'the start is moved forward by the output delay');
        fake.made[0].currentTime = 1;
        src.sync(T0 + 1, true);
        same(fake.made[0].players.length, 1, 'which does not count as drift');
        src.sync(T0 + 1, true, 0.5);
        near(fake.made[0].players[1].starts[0].offset, 1.01, 1e-9, 'at half speed the delay covers half as much of the loop');
        src.dispose();

        // a context that will not take 44100 Hz, and buffers without copyToChannel
        fake = fakeAudio({ refuseRate: true, oldBuffers: true });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(1);
        same(fake.made.length, 1, 'the rate is refused: a plain context is made in its place');
        same(fake.made[0].asked, null, 'without wishes');
        same(fake.made[0].sampleRate, 48000, 'at the rate of the browser');
        src.sync(T0, true);
        same(fake.made[0].players[0].buffer.sampleRate, 44100, 'the buffer stays at 44100 Hz, the browser plays it at the right speed');
        check(sameSamples(fake.made[0].players[0].buffer.data, loop.samples), 'and holds the loop');
        src.dispose();

        // a browser where the sound cannot be started at all
        const counter = { asked: 0 };
        fake = fakeAudio({ noPlayers: counter });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(1);
        src.sync(T0, true);
        same(src.state.error, sentence('audio.noSound'), 'a start that fails ends in a sentence');
        src.sync(T0 + 1, true);
        src.sync(T0 + 2, true);
        same(counter.asked, 1, 'and is not tried again on every frame');
        check(src.read(T0 + 2) instanceof Float32Array, 'the picture still gets its samples');
        // another sound gets its own try, and when that one starts the sentence goes away
        counter.mended = true;
        src.sync(T0 + 3, true);
        same(fake.made[0].players.length, 0, 'the loop that failed is still left alone');
        src.setMusic({ bpm: 100 });
        let news = 0;
        src.on('change', function () { news += 1; });
        src.sync(T0 + 3, true);
        same(fake.made[0].players.length, 1, 'another loop is tried');
        same(src.state.error, null, 'it starts: the sentence goes away');
        same(news, 1, 'and the page is told');
        src.sync(T0 + 3, true);
        same(news, 1, 'once');
        src.dispose();

        // a browser that has no context to give at first
        fake = fakeAudio({ failFirst: 2 });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(1);
        same(src.state.error, sentence('audio.noSound'), 'no context to be had: a sentence');
        same(fake.made.length, 0, 'and nothing made');
        src.sync(T0, true);
        same(src.state.error, sentence('audio.noSound'), 'which stays while nothing works');
        src.setVolume(1);
        same(fake.made.length, 1, 'the volume is set again and this time there is a context');
        same(src.state.error, null, 'so the sentence goes away');
        src.sync(T0 + 1, true);
        same(fake.made[0].players.length, 1, 'and the sound starts');
        src.dispose();

        // no Web Audio at all
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: null, mediaDevices: null, document: null });
        await src.setMode('music');
        src.setVolume(1);
        same(src.state.error, sentence('audio.noSound'), 'no Web Audio: a sentence');
        src.sync(T0, true);
        src.dispose();
    });

    await group('microphone', async function () {
        // A microphone that hears a ramp: sample number n has the value n / 1000000. `heard`
        // is the number of the newest sample.
        let heard = 0;
        function hear(out) {
            for (let i = 0; i < out.length; i++) { out[i] = (heard - (out.length - 1) + i) / 1e6; }
        }
        let stream = fakeStream();
        let fake = fakeAudio({ hear: hear });
        let devices = fakeMicrophone(function () { return Promise.resolve(stream); });
        let src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        const told = [];
        src.on('change', function (st) { told.push(st.mode + (st.error ? ', with a sentence' : '')); });
        const asking = src.setMode('mic');
        alike(told, ['mic'], 'the page hears about the new mode at once, while the browser still asks');
        same(src.read(1), null, 'and until the answer comes it reads as silence');
        let state = await asking;
        alike(told, ['mic', 'mic'], 'and it is told again when the microphone runs');
        same(state.mode, 'mic', 'microphone mode');
        same(state.error, null, 'no error');
        same(state.bpm, null, 'no tempo');
        same(devices.asked.length, 1, 'the browser is asked once');
        alike(devices.asked[0], { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false },
            'for plain sound, with the helpers for calls switched off');
        same(fake.made.length, 1, 'one context for the microphone');
        const ctx = fake.made[0];
        same(ctx.asked.sampleRate, 44100, 'asked to run at 44100 Hz');
        same(ctx.inputs[0].stream, stream, 'the stream goes in');
        const analyser = ctx.analysers[0];
        same(ctx.inputs[0].to[0], analyser, 'into a node that hands out the newest samples');
        same(analyser.fftSize, 1024, 'of which 1024 are wanted');
        same(analyser.smoothingTimeConstant, 0, 'unsmoothed');
        same(analyser.to[0].gain.value, 0, 'the chain ends in a gain of 0');
        same(analyser.to[0].to[0], ctx.destination, 'so the microphone is never heard from the speakers');

        // the buffer of the suit only changes when a whole block has come in
        heard = 5000;
        ctx.currentTime = 0.01;
        let block = src.read(123);
        check(block instanceof Float32Array && block.length === 1024, 'read gives 1024 floats');
        let right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - (5000 - 1023 + i) / 1e6) < 1e-9; }
        check(right, 'the newest 1024 samples, oldest first');
        const kept = Float32Array.from(block);
        heard = 5500;
        ctx.currentTime = 0.02;
        check(sameSamples(src.read(124), kept), 'more sound, but no new block yet on the clock of the sound card: the same samples');
        same(analyser.reads, 1, 'the browser is not even asked');
        ctx.currentTime = 0.0233;
        block = src.read(125);
        near(block[1023], 5500 / 1e6, 1e-9, 'a block later: the newest samples');
        same(analyser.reads, 2, 'fetched once');
        same(src.beatAt(125), null, 'a microphone has no beat');
        src.setVolume(1);
        src.sync(125, true);
        check(fake.made.every(function (c) { return c.players.length === 0; }), 'the microphone is not played back, whatever the volume');

        // leaving the mode lets go of the microphone
        await src.setMode('off');
        same(stream.track.stopped, 1, 'another mode stops the microphone');
        same(ctx.inputs[0].cut, 1, 'unplugs it');
        same(ctx.closed, 1, 'and closes its context');
        same(src.read(126), null, 'off reads nothing');

        // the microphone goes away by itself
        stream = fakeStream();
        await src.setMode('mic');
        check(src.read(127) instanceof Float32Array, 'picked again: it reads again');
        stream.track.listeners.ended();
        same(src.state.error, sentence('audio.micStopped'), 'a microphone that stops by itself: a sentence says so');
        same(src.state.mode, 'mic', 'the mode stays');
        same(src.read(128), null, 'and it reads as silence');
        stream = fakeStream();
        state = await src.setMode('mic');
        same(state.error, null, 'picking it again tries again');
        same(devices.asked.length, 3, 'the browser is asked again');
        src.dispose();
        same(stream.track.stopped, 1, 'dispose lets go of the microphone');

        // a browser that gives 48000 Hz whatever is asked: the samples are brought back to 44100
        heard = 0;
        fake = fakeAudio({ hear: hear, ownRate: 48000 });
        stream = fakeStream();
        devices = fakeMicrophone(function () { return Promise.resolve(stream); });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        await src.setMode('mic');
        same(fake.made[0].sampleRate, 48000, 'the browser runs at 48000 Hz');
        same(fake.made[0].analysers[0].fftSize, 2048, 'so more samples are fetched');
        heard = 90000;
        block = src.read(1);
        right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - (90000 - (1023 - i) * 48000 / 44100) / 1e6) < 2e-8; }
        check(right, 'and read back on a straight line at 44100 Hz, the newest sample last');
        src.dispose();

        // a browser that will not join a 44100 Hz context to the microphone
        fake = fakeAudio({ hear: hear, refuseStream: function (c) { return !!c.asked; } });
        stream = fakeStream();
        devices = fakeMicrophone(function () { return Promise.resolve(stream); });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        state = await src.setMode('mic');
        same(state.error, null, 'the rates do not match: no error');
        same(fake.made.length, 2, 'a second context is made');
        same(fake.made[0].closed, 1, 'the first one is closed');
        same(fake.made[1].asked, null, 'the second one has the rate of the browser');
        same(fake.made[1].analysers[0].fftSize, 2048, 'and enough samples are fetched for it');
        check(src.read(1) instanceof Float32Array, 'it reads');
        src.dispose();

        // an old browser that only hands out bytes
        fake = fakeAudio({ bytesOnly: true, hearBytes: function (out) { for (let i = 0; i < out.length; i++) { out[i] = 128 + ((i % 64) - 32); } } });
        stream = fakeStream();
        devices = fakeMicrophone(function () { return Promise.resolve(stream); });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        await src.setMode('mic');
        block = src.read(1);
        right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - ((i % 64) - 32) / 128) < 1e-7; }
        check(right, 'bytes are read as -1..1 around 128');
        src.dispose();

        // everything that can be in the way ends in a sentence
        const cases = [
            ['NotAllowedError', 'audio.micDenied'], ['PermissionDeniedError', 'audio.micDenied'], ['SecurityError', 'audio.micDenied'],
            ['NotFoundError', 'audio.micNone'], ['OverconstrainedError', 'audio.micNone'],
            ['NotReadableError', 'audio.micBusy'], ['AbortError', 'audio.micBusy'], ['SomethingElse', 'audio.micFailed']
        ];
        for (let i = 0; i < cases.length; i++) {
            fake = fakeAudio({ hear: hear });
            devices = fakeMicrophone(function () { return Promise.reject(refusal(cases[i][0])); });
            src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
            state = await src.setMode('mic');
            same(state.error, sentence(cases[i][1]), cases[i][0] + ' ends in the right sentence');
            same(state.mode, 'mic', cases[i][0] + ': the mode stays picked');
            same(src.read(1), null, cases[i][0] + ': it reads as silence');
            same(fake.made.length, 0, cases[i][0] + ': no context is made');
            src.dispose();
        }
        devices = fakeMicrophone(function () { throw refusal('TypeError'); });
        src = audio.createSource({ AudioContext: fakeAudio({ hear: hear }).AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        state = await src.setMode('mic');
        same(state.error, sentence('audio.micFailed'), 'a browser that throws right away: a sentence, no exception');
        src.dispose();
        [null, undefined, {}].forEach(function (none) {
            src = audio.createSource({ AudioContext: fakeAudio({ hear: hear }).AudioContext, OfflineAudioContext: null, mediaDevices: none, document: null });
            src.setMode('mic');
            same(src.state.error, sentence('audio.micMissing'), 'no way to ask for a microphone (' + JSON.stringify(none) + '): a sentence, at once');
            src.dispose();
        });
        devices = fakeMicrophone(function () { return Promise.resolve(fakeStream()); });
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: null, mediaDevices: devices, document: null });
        state = await src.setMode('mic');
        same(state.error, sentence('audio.micMissing'), 'a microphone but no Web Audio: a sentence');
        same(devices.asked.length, 0, 'and the browser is not even asked');
        src.dispose();
        fake = fakeAudio({ hear: hear, refuseStream: function () { return true; } });
        stream = fakeStream();
        devices = fakeMicrophone(function () { return Promise.resolve(stream); });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        state = await src.setMode('mic');
        same(state.error, sentence('audio.micFailed'), 'a stream that cannot be wired up: a sentence');
        same(stream.track.stopped, 1, 'and the microphone is let go');
        check(fake.made.every(function (c) { return c.closed === 1; }), 'with every context closed');
        src.dispose();

        // the person moves on while the browser is still asking
        let give = null;
        fake = fakeAudio({ hear: hear });
        stream = fakeStream();
        devices = fakeMicrophone(function () { return new Promise(function (resolve) { give = resolve; }); });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: devices, document: null });
        const waiting = src.setMode('mic');
        const moved = src.setMode('music');
        give(stream);
        await waiting;
        await moved;
        same(src.state.mode, 'music', 'the later wish wins');
        same(src.state.error, null, 'without an error');
        same(stream.track.stopped, 1, 'the microphone that came too late is let go');
        same(fake.made.length, 0, 'and no context is made for it');
        check(src.read(1) instanceof Float32Array, 'the music reads');
        // a refusal that comes too late is no news either
        let refuse = null;
        devices.getUserMedia = function () { return new Promise(function (resolve, reject) { refuse = reject; }); };
        const late = src.setMode('mic');
        const on = src.setMode('music');
        refuse(refusal('NotAllowedError'));
        await late;
        await on;
        same(src.state.error, null, 'a late refusal does not put up an error');
        src.dispose();
    });

    await group('sound files', async function () {
        const T0 = 2000;
        let decoder = fakeDecoder({ decode: plainDecode });
        let fake = fakeAudio({});
        let src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        const song = ramp(50000, 1e-5);
        let state = await src.loadFile(fakeFile('song.wav', song));
        same(state, src.state, 'loadFile resolves with the state');
        same(state.error, null, 'no error');
        same(state.file, 'song.wav', 'the name of the file is kept');
        near(state.seconds, 50000 / RATE, 1e-12, 'and how long it is');
        same(state.mode, 'off', 'loading does not pick the mode');
        same(decoder.made.length, 1, 'one decoder');
        alike([decoder.made[0].channels, decoder.made[0].length, decoder.made[0].sampleRate], [1, 1, 44100], 'a silent one that works at 44100 Hz');
        same(fake.made.length, 0, 'and nothing that could make a sound');
        same(src.read(T0), null, 'still off');
        state = await src.setMode('file');
        same(state.error, null, 'file mode with a file');
        same(state.bpm, null, 'a file has no known tempo');
        same(src.beatAt(T0), null, 'and no beat');
        check(sameSamples(src.read(T0), loopPart(song, -N)), 'the file starts at its start when it is picked');
        check(sameSamples(src.read(T0 + 0.5), loopPart(song, (Math.floor(0.5 * RATE / N) - 1) * N)), 'half a second in');
        check(sameSamples(src.read(T0 + 2.0), loopPart(song, (Math.floor(2.0 * RATE / N) - 1) * N)), 'past its end it goes round');
        src.setVolume(0.6);
        src.sync(T0 + 2.0, true);
        const node = fake.made[0].players[0];
        same(node.buffer.length, 50000, 'the speakers get the file');
        check(sameSamples(node.buffer.data, song), 'sample for sample');
        near(node.starts[0].offset, mod(2.0, 50000 / RATE), 1e-9, 'from the place the clock is at');

        // a second file while the first one plays
        const other = ramp(30000, -2e-5);
        state = await src.loadFile(fakeFile('other.ogg', other));
        same(state.file, 'other.ogg', 'the new file takes over');
        same(node.stops.length, 1, 'the old sound stops');
        check(sameSamples(src.read(T0 + 9), loopPart(other, -N)), 'and the new file starts at its start');
        check(sameSamples(src.read(T0 + 9.5), loopPart(other, (Math.floor(0.5 * RATE / N) - 1) * N)), 'half a second in');
        src.sync(T0 + 9.5, true);
        same(fake.made[0].players[1].buffer.length, 30000, 'the speakers get the new one');

        // two channels become one, another rate becomes 44100
        decoder = fakeDecoder({ decode: function () { return soundBuffer([ramp(4000, 1e-4), ramp(4000, -5e-5)], RATE); } });
        src.dispose();
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        await src.loadFile(fakeFile('stereo.flac', new Float32Array(8)));
        await src.setMode('file');
        src.rewind(T0);
        let block = src.read(T0 + 2048.5 / RATE);
        let right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - (1024 + i) * 2.5e-5) < 1e-7; }
        check(right, 'two channels are averaged into one');
        decoder = fakeDecoder({ decode: function () { return soundBuffer([ramp(3000, 1e-4)], 22050); } });
        src.dispose();
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        state = await src.loadFile(fakeFile('slow.wav', new Float32Array(8)));
        near(state.seconds, 3000 / 22050, 1e-12, 'a file at 22050 Hz keeps its length in seconds');
        await src.setMode('file');
        src.rewind(T0);
        block = src.read(T0 + 2048.5 / RATE);
        right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - (1024 + i) * 0.5e-4) < 1e-7; }
        check(right, 'and is stretched to 44100 Hz on straight lines');
        src.dispose();

        // the old kind of decoder that calls back, an ArrayBuffer in place of a file
        decoder = fakeDecoder({ decode: plainDecode, callbacks: true });
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        state = await src.loadFile(song.buffer.slice(0));
        same(state.error, null, 'a decoder that calls back and plain bytes: fine');
        same(state.file, null, 'bytes have no name');
        near(state.seconds, 50000 / RATE, 1e-12, 'but a length');
        decoder = fakeDecoder({ decode: function () { throw new Error('not sound'); }, callbacks: true });
        src.dispose();
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        state = await src.loadFile(fakeFile('notes.txt', new Float32Array(8)));
        same(state.error, sentence('audio.fileUnreadable'), 'a decoder that calls back with a failure: a sentence');
        src.dispose();

        // no offline decoder: the context of the speakers does it
        fake = fakeAudio({ decode: plainDecode });
        src = audio.createSource({ AudioContext: fake.AudioContext, OfflineAudioContext: null, mediaDevices: null, document: null });
        state = await src.loadFile(fakeFile('song.wav', song));
        same(state.error, null, 'no offline decoder: the other context decodes');
        same(state.file, 'song.wav', 'and the file is there');
        src.dispose();

        // what can go wrong ends in a sentence, and the file from before stays
        decoder = fakeDecoder({ decode: function (bytes) {
            if (bytes.byteLength === 4 * 77) { throw new Error('not sound'); }
            return plainDecode(bytes);
        } });
        src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        state = await src.setMode('file');
        same(state.error, sentence('audio.noFile'), 'file mode before any file: a sentence');
        state = await src.loadFile(fakeFile('song.wav', song));
        same(state.error, null, 'a file arrives: the sentence goes away');
        check(sameSamples(src.read(T0), loopPart(song, -N)), 'and it reads, from its start');
        check(sameSamples(src.read(T0 + 0.5), loopPart(song, (Math.floor(0.5 * RATE / N) - 1) * N)), 'half a second in');
        state = await src.loadFile(fakeFile('notes.txt', new Float32Array(77)));
        same(state.error, sentence('audio.fileUnreadable'), 'a file that is no sound: a sentence');
        same(state.file, 'song.wav', 'the file from before stays');
        check(src.read(T0 + 1) instanceof Float32Array, 'and still reads');
        state = await src.loadFile(fakeFile('tiny.wav', new Float32Array(100)));
        same(state.error, sentence('audio.fileEmpty'), 'a file with next to nothing in it: a sentence');
        const decodedBefore = decoder.made.reduce(function (n, d) { return n + d.decoded; }, 0);
        state = await src.loadFile({ name: 'huge.wav', size: 200 * 1024 * 1024, arrayBuffer: function () { throw new Error('must not be read'); } });
        same(state.error, SM.t('audio.fileTooBig', { mb: 96 }), 'a file that is too big: a sentence with the limit in it');
        check(state.error.indexOf('96') > 0, 'the limit is 96 MB');
        same(decoder.made.reduce(function (n, d) { return n + d.decoded; }, 0), decodedBefore, 'and it is not even read');
        state = await src.loadFile({ name: 'gone.wav', size: 10, arrayBuffer: function () { return Promise.reject(new Error('gone')); } });
        same(state.error, sentence('audio.fileUnreadable'), 'a file that cannot be read from disk: a sentence');
        state = await src.loadFile({ name: 'odd.wav', size: 10 });
        same(state.error, sentence('audio.fileUnreadable'), 'a thing that is no file: a sentence');
        state = await src.loadFile(undefined);
        same(state.error, sentence('audio.noFile'), 'nothing at all: a sentence');
        state = await src.loadFile(fakeFile('song.wav', song));
        same(state.error, null, 'a good file clears it');

        // two files in a row: the one asked for last wins, even when it is ready first
        const slow = src.loadFile(fakeFile('slow.wav', ramp(20000, 1e-5), 30));
        const quick = src.loadFile(fakeFile('quick.wav', ramp(10000, 1e-5), 0));
        await quick;
        same(src.state.file, 'quick.wav', 'the second file is in');
        await slow;
        same(src.state.file, 'quick.wav', 'and the first one, ready later, does not push it out');
        near(src.state.seconds, 10000 / RATE, 1e-12, 'its length is the one shown');
        src.dispose();
    });

    await group('how loud the bars are', function () {
        const flat = new Float32Array(W).fill(0.5);
        alike(audio.bars(flat, 6000), [0.5, 0.5, 0.5], 'the same all over the row: the same in every bar');
        alike(audio.bars(new Float32Array(W), 6000), [0, 0, 0], 'an empty row: nothing');

        // on a row that climbs in a straight line the bar is the height of its middle
        const climb = new Float32Array(W).map(function (v, i) { return i / (W - 1); });
        [6000, 16000].forEach(function (top) {
            const place = function (hz) { return Math.log(hz / 20) / Math.log(top / 20); };
            const got = audio.bars(climb, top);
            near(got[0], (place(45) + place(150)) / 2, 1e-6, 'low is 45 to 150 Hz, top ' + top);
            near(got[1], (place(150) + place(800)) / 2, 1e-6, 'mid is 150 to 800 Hz, top ' + top);
            near(got[2], (place(800) + 1) / 2, 1e-6, 'high is 800 Hz and up, top ' + top);
        });

        // the layers must split the sound in the same places, or the bars show something else
        require('../js/kit.js');
        same(SM.kit.signals.bass.code, 'float bass = loud(45.0, 150.0) * audioReact;', 'low is what the kit calls bass');
        same(SM.kit.signals.mids.code, 'float mids = loud(150.0, 800.0) * audioReact;', 'mid is its mids');
        same(SM.kit.signals.highs.code, 'float highs = loud(800.0, AUDIO_TOP_HZ) * audioReact;', 'high is its highs');
    });

    await group('the gain for a sound file', async function () {
        const settingsBefore = withValues(SUIT_NOW, { auto_gain: true, min_gain: 1.0 });
        const song = loudSong(20);
        same(peakOf(song), 1, 'the song goes all the way up, like anything you buy');

        // what the bars do when the song plays through the chain
        function play(samples, settings) {
            const spectrum = new audio.Spectrum(settings);
            const block = new Float32Array(N);
            const low = [];
            const all = [];
            for (let f = 60; f < samples.length / RATE * 60; f++) {
                audio.loopBlock(samples, (Math.floor(f / 60 * RATE / N) - 1) * N, block);
                const bars = audio.bars(spectrum.process(block), settings.max_freq_hz);
                low.push(bars[0]);
                all.push(Math.max(bars[0], bars[1], bars[2]));
            }
            low.sort(function (a, b) { return a - b; });
            return {
                full: all.filter(function (v) { return v > 0.97; }).length / all.length,
                quiet: low[Math.floor(low.length * 0.1)],
                loud: low[Math.floor(low.length * 0.9)]
            };
        }
        const tuned = function (samples, settings) { return withValues(settings, { min_gain: audio.gainFor(samples, settings) }); };

        const stuck = play(song, SUIT_NOW);
        check(stuck.full > 0.5, 'with the gain for the microphone a bar sits at full most of the time (' + stuck.full.toFixed(2) + ')');
        [['the fixed gain', SUIT_NOW], ['automatic gain', settingsBefore]].forEach(function (pair) {
            const free = play(song, tuned(song, pair[1]));
            check(free.full < 0.1, pair[0] + ': with its own gain hardly ever (' + free.full.toFixed(2) + ')');
            check(free.loud > 0.7, pair[0] + ': the strong beats still get near the top (' + free.loud.toFixed(2) + ')');
            check(free.loud - free.quiet > 0.3, pair[0] + ': and the low bar moves (' + free.quiet.toFixed(2) + ' to ' + free.loud.toFixed(2) + ')');
        });

        // it follows how loud the file is, and never goes above config.yaml
        const gain = audio.gainFor(song, SUIT_NOW);
        check(gain > 0 && gain < 10, 'a loud song gets less than the 10 of config.yaml (' + gain.toFixed(2) + ')');
        const times = function (k) { return song.map(function (v) { return v * k; }); };
        near(audio.gainFor(times(0.5), SUIT_NOW) / gain, 2, 1e-4, 'half as loud: twice the gain');
        near(audio.gainFor(song, withValues(SUIT_NOW, { ref_level: 100 })) / gain, 2, 1e-4, 'twice the ref_level: twice the gain');
        same(audio.gainFor(song, withValues(SUIT_NOW, { min_gain: gain / 2 })), gain / 2, 'a gain that is low enough already stays');
        same(audio.gainFor(times(0.001), SUIT_NOW), 10, 'a quiet file is not turned up');
        [new Float32Array(RATE), new Float32Array(100), new Float32Array(0), null].forEach(function (nothing) {
            same(audio.gainFor(nothing, SUIT_NOW), 10, 'silence, or next to no samples: the gain of config.yaml');
        });
        same(audio.gainFor(new Float32Array(RATE).fill(NaN), SUIT_NOW), 10, 'samples that are no numbers: the same');

        // the loudest part counts, however short it is next to the rest
        const late = new Float32Array(100 * RATE);
        for (let i = 0; i < late.length; i++) { late[i] = song[i % song.length] * (i < 80 * RATE ? 0.05 : 1); }
        near(audio.gainFor(late, SUIT_NOW) / gain, 1, 0.1, 'quiet for 80 seconds, then loud: the gain for the loud part');

        // An hour of music with a beat as long as two looks. Looks at even steps would only
        // ever see two places of the beat.
        const hour = 3600 * RATE;
        const beat = Math.round(hour / 24 / 128 * 2);
        const step = new Float32Array(beat);
        for (let i = 0; i < beat; i++) { step[i] = Math.sin(2 * Math.PI * 86 * i / RATE) * Math.exp(-3 * i / beat); }
        const gains = [0, 0.25, 0.5, 0.75].map(function (shift) {
            return audio.gainFor({
                length: hour,
                subarray: function (from) { return loopPart(step, from + Math.round(shift * beat)); }
            }, SUIT_NOW);
        });
        const spread = Math.max.apply(null, gains) / Math.min.apply(null, gains);
        check(spread < 1.25, 'where the beat falls does not change the gain (' + gains.map(function (g) { return g.toFixed(2); }).join(', ') + ')');

        // the source knows what plays, and only a file gets its own gain
        const decoder = fakeDecoder({ decode: plainDecode });
        const src = audio.createSource({ AudioContext: null, OfflineAudioContext: decoder.OfflineAudioContext, mediaDevices: null, document: null });
        const mine = withValues(SUIT_NOW, {});
        alike(src.settingsFor(mine), SUIT_NOW, 'off: config.yaml as it is');
        await src.loadFile(fakeFile('song.wav', song));
        alike(src.settingsFor(mine), SUIT_NOW, 'a file that is loaded but does not play changes nothing');
        await src.setMode('file');
        alike(src.settingsFor(mine), withValues(SUIT_NOW, { min_gain: gain }), 'the file plays: its own gain, the rest as it is');
        alike(mine, SUIT_NOW, 'what was passed in is left alone');
        alike(src.settingsFor(undefined), withValues(CODE_DEFAULTS, { min_gain: audio.gainFor(song, CODE_DEFAULTS) }), 'no settings: those of the engine code');
        await src.loadFile(fakeFile('soft.wav', times(0.5)));
        near(src.settingsFor(mine).min_gain / gain, 2, 1e-4, 'another file: another gain');
        await src.setMode('music');
        alike(src.settingsFor(mine), SUIT_NOW, 'the test music: config.yaml as it is');
        await src.setMode('mic');
        alike(src.settingsFor(mine), SUIT_NOW, 'the microphone: the same');
        src.dispose();
    });

    await group('sample helpers', function () {
        // loopBlock: 1024 samples of a sound that goes round and round
        const round = ramp(3000, 1);
        let block = audio.loopBlock(round, 0);
        check(block instanceof Float32Array && block.length === 1024 && block[0] === 0 && block[1023] === 1023, 'loopBlock from the start');
        block = audio.loopBlock(round, 2500);
        check(block[0] === 2500 && block[499] === 2999 && block[500] === 0 && block[1023] === 523, 'loopBlock runs round the end');
        block = audio.loopBlock(round, -10);
        check(block[0] === 2990 && block[10] === 0, 'loopBlock with a negative start counts back from the end');
        block = audio.loopBlock(round, 3000 * 7 + 5);
        same(block[0], 5, 'loopBlock many loops in');
        const out = new Float32Array(1024);
        same(audio.loopBlock(round, 100, out, 0.5), out, 'loopBlock fills the array it is given');
        check(out[0] === 50 && out[1] === 50.5, 'times the gain');
        check(peakOf(audio.loopBlock(null, 0)) === 0 && peakOf(audio.loopBlock(new Float32Array(0), 0, out)) === 0, 'loopBlock of nothing is silence');
        block = audio.loopBlock(ramp(100, 1), 0);
        check(block[99] === 99 && block[100] === 0 && block[1023] === 23, 'a sound shorter than a block goes round inside it');

        // resampleLinear
        const line = ramp(1000, 0.001);
        let made = audio.resampleLinear(line, 22050, 44100);
        same(made.length, 2000, 'twice the rate: twice the samples');
        let right = true;
        for (let i = 0; i < 1999; i++) { right = right && Math.abs(made[i] - i * 0.0005) < 1e-7; }
        check(right, 'on the straight line between the old ones');
        near(made[1999], 0.999, 1e-7, 'the last one holds the last value');
        made = audio.resampleLinear(line, 48000, 44100);
        same(made.length, 918, '48000 to 44100: 918 samples of 1000');
        right = true;
        for (let i = 0; i < made.length; i++) { right = right && Math.abs(made[i] - i * (48000 / 44100) * 0.001) < 1e-7; }
        check(right, 'each one read off the line at its own time');
        made = audio.resampleLinear(line, 44100, 44100);
        check(sameSamples(made, line) && made !== line, 'the same rate gives a copy');
        check(sameSamples(audio.resampleLinear(line, 0, 44100), line), 'a rate of 0 leaves the samples alone');
        same(audio.resampleLinear(new Float32Array(0), 48000, 44100).length, 0, 'nothing in, nothing out');
        const wave = signal(function (i) { return Math.sin(2 * Math.PI * 5 * i / N); });
        made = audio.resampleLinear(wave, 48000, 44100);
        right = true;
        for (let i = 0; i < made.length; i++) { right = right && Math.abs(made[i] - Math.sin(2 * Math.PI * 5 * i * (48000 / 44100) / N)) < 1e-3; }
        check(right, 'a slow sine comes out as the same sine');

        // newestBlock: the newest 1024 samples at 44100 Hz out of a recording at another rate
        const recording = ramp(2048, 0.001);
        block = audio.newestBlock(recording, 48000);
        check(block instanceof Float32Array && block.length === 1024, 'newestBlock gives 1024 floats');
        right = true;
        for (let i = 0; i < N; i++) { right = right && Math.abs(block[i] - (2047 - (1023 - i) * 48000 / 44100) * 0.001) < 2e-6; }
        check(right, 'the newest sample last, the others at steps of 1 / 44100 s before it');
        block = audio.newestBlock(recording, 44100);
        check(sameSamples(block, recording.subarray(1024)), 'the same rate: just the newest 1024');
        block = audio.newestBlock(ramp(600, 0.001), 44100);
        check(block[0] === 0 && block[423] === 0 && Math.abs(block[424]) < 1e-9 && Math.abs(block[1023] - 0.599) < 1e-7, 'what lies before the recording is silence');
        same(audio.newestBlock(recording, 48000, out), out, 'newestBlock fills the array it is given');
    });

    await group('house rules', function () {
        const files = [path.join(__dirname, '..', 'js', 'audio.js'), __filename];
        const endash = String.fromCharCode(0x2013);
        const emdash = String.fromCharCode(0x2014);
        const semicolon = String.fromCharCode(59);
        files.forEach(function (file) {
            const name = path.basename(file);
            const text = fs.readFileSync(file, 'utf8');
            check(text.indexOf(endash) < 0 && text.indexOf(emdash) < 0, name + ': no long dashes anywhere');
            const comments = commentsOf(text);
            check(comments.length > 40, name + ': the comments were found (' + comments.length + ')');
            const bad = comments.filter(function (c) { return c.text.indexOf(semicolon) >= 0; });
            check(bad.length === 0, name + ': no semicolon in a comment' + (bad.length ? ', see line ' + bad[0].line : ''));
            check(text.indexOf('\t') < 0, name + ': spaces, no tabs');
            check(text.indexOf('\'use strict\'') >= 0, name + ': strict mode');
        });
        const table = SM.strings.tables.en;
        const keys = Object.keys(table).filter(function (k) { return k.indexOf('audio.') === 0; });
        same(keys.length, 12, 'the sentences of this part are in the string table');
        keys.forEach(function (k) {
            const text = table[k];
            check(text.indexOf(semicolon) < 0 && text.indexOf(endash) < 0 && text.indexOf(emdash) < 0, k + ': a plain sentence, no semicolon, no long dash');
        });
    });

    finished = true;
    console.log('ok ' + total + ' checks');
}

main().catch(function (err) {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
});
