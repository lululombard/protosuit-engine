// Shader maker, the suit's sound. Three things live here:
// the chain that turns what the microphone hears into the 512x2 texture a shader reads
// (a port of engine/renderer/audio_capture.py, number for number), a short club loop
// written out by code so there is always something to listen to, and the sound sources
// of the page (that loop, the microphone, a sound file).
// Plain script, no build step. Everything but the microphone and the speakers runs in Node.
(function (root) {
    'use strict';

    if (!(root.SM && root.SM.util) && typeof require === 'function') { require('./core.js'); }
    var SM = root.SM = root.SM || {};

    SM.strings.add('en', {
        'audio.noSound': 'This browser cannot play sound from a page. The picture still follows the sound.',
        'audio.micMissing': 'This browser will not give a microphone to this page. That only works when the address starts with localhost or https. The test music works everywhere.',
        'audio.micDenied': 'The microphone is not allowed for this page. Allow it in the browser, then pick the microphone again.',
        'audio.micNone': 'No microphone was found on this computer.',
        'audio.micBusy': 'The microphone could not be opened. Another program may be using it.',
        'audio.micFailed': 'The microphone could not be started.',
        'audio.micStopped': 'The microphone stopped. Pick it again to carry on.',
        'audio.noFile': 'No sound file is loaded yet. Pick one first.',
        'audio.noDecode': 'This browser cannot read sound files in a page.',
        'audio.fileUnreadable': 'That file could not be read as sound. Try an mp3, wav or ogg file.',
        'audio.fileTooBig': 'That file is too big. Pick one under {mb} MB.',
        'audio.fileEmpty': 'That file holds no sound.'
    });

    var audio = SM.audio = {};

    // ---- the engine's fixed numbers (the class constants of AudioCapture)
    var FFT_SIZE = 1024;       // samples in one look at the sound
    var WIDTH = 512;           // texels in one row of the texture
    var RATE = 44100;          // samples per second
    var PROCESS_HZ = 60;       // looks per second
    var LOW_HZ = 20.0;         // left end of the spectrum row
    var FLOOR_RATE = 0.01;     // how fast the noise floor follows the sound
    var HZ_PER_BIN = RATE / FFT_SIZE;
    var MAX_STEPS = 6;         // most looks one call of advance catches up on
    var TAU = 2 * Math.PI;
    var f32 = Math.fround;     // the engine keeps its numbers in single precision, so do we

    audio.FFT_SIZE = FFT_SIZE;
    audio.WIDTH = WIDTH;
    audio.SAMPLE_RATE = RATE;
    audio.PROCESS_HZ = PROCESS_HZ;
    audio.BLOCK_SECONDS = FFT_SIZE / RATE;

    function isNumber(v) { return typeof v === 'number' && isFinite(v); }
    function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
    function mod(a, n) { var r = a % n; return r < 0 ? r + n : r; }

    // ---- settings (the audio_capture block of config.yaml)
    // What the engine takes when a key is missing from the block.
    var DEFAULTS = {
        ref_level: 50.0,
        noise_filter: true,
        auto_gain: true,
        min_gain: 1.0,
        max_gain: 5.0,
        peak_attack: 0.4,
        peak_release: 0.15,
        max_freq_hz: 6000.0,
        band_edges_hz: [150.0, 800.0],
        noise_gate: 0.02,
        max_peak_jump: 0.5,
        smooth_factor: 0.3
    };
    var NUMBER_KEYS = ['ref_level', 'min_gain', 'max_gain', 'peak_attack', 'peak_release', 'max_freq_hz',
        'noise_gate', 'max_peak_jump', 'smooth_factor'];
    var SWITCH_KEYS = ['noise_filter', 'auto_gain'];

    // true where Python would say true, since the engine reads its switches that way
    function truthy(v) {
        if (v === null || v === undefined || v === false || v === 0 || v === '') { return false; }
        if (Array.isArray(v)) { return v.length > 0; }
        if (typeof v === 'object') { return Object.keys(v).length > 0; }
        return true;
    }

    // Settings keep the names of config.yaml. A missing key takes the engine's default.
    // A value the engine could not run with (text where a number belongs) takes it too.
    audio.settingsFromConfig = function (obj) {
        var src = (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
        var out = {};
        NUMBER_KEYS.forEach(function (k) { out[k] = isNumber(src[k]) ? src[k] : DEFAULTS[k]; });
        SWITCH_KEYS.forEach(function (k) { out[k] = has(src, k) ? truthy(src[k]) : DEFAULTS[k]; });
        var edges = src.band_edges_hz;
        out.band_edges_hz = (Array.isArray(edges) && edges.every(isNumber)) ? edges.slice() : DEFAULTS.band_edges_hz.slice();
        return out;
    };

    audio.defaults = audio.settingsFromConfig();

    // ---- the frequency axis of the spectrum row
    // Texel i sits at a frequency that goes in equal log steps from 20 Hz to max_freq_hz,
    // worked out the way numpy.logspace does it (the last one is pinned to the top).
    function axisHz(i, maxHz) {
        var start = Math.log10(LOW_HZ), stop = Math.log10(maxHz);
        var step = (stop - start) / (WIDTH - 1);
        return Math.pow(10, i >= WIDTH - 1 ? stop : i * step + start);
    }

    function clampTexel(i) {
        i = Math.floor(i);
        return i > 0 ? (i > WIDTH - 1 ? WIDTH - 1 : i) : 0;
    }

    function topHz(settings) {
        return settings && isNumber(settings.max_freq_hz) ? settings.max_freq_hz : DEFAULTS.max_freq_hz;
    }

    // the frequency texel i stands for, in Hz
    audio.texelHz = function (i, settings) { return axisHz(clampTexel(i), topHz(settings)); };

    // Which of the 512 FFT bins texel i shows. The engine cuts the fraction off and then
    // clamps, so the first texels all show bin 0 and the low bins are spread over many texels.
    function binOf(hz) {
        var bin = Math.trunc(hz / HZ_PER_BIN);
        if (!(bin > 0)) { return 0; }
        return bin > WIDTH - 1 ? WIDTH - 1 : bin;
    }

    audio.texelBin = function (i, settings) { return binOf(audio.texelHz(i, settings)); };

    audio.texelBins = function (settings) {
        var out = new Uint16Array(WIDTH), top = topHz(settings), i;
        for (i = 0; i < WIDTH; i++) { out[i] = binOf(axisHz(i, top)); }
        return out;
    };

    // The texel ranges that get their own automatic gain: [{start, end}], end not included.
    // Each edge lands on the first texel at or above it, and a band is never empty on paper,
    // so two edges on the same texel make bands that overlap, exactly like the engine's slices.
    audio.bandSlices = function (settings) {
        var top = topHz(settings), hz = new Float64Array(WIDTH), cuts = [0], out = [], i, lo, hi, mid, edge;
        var edges = settings && Array.isArray(settings.band_edges_hz) ? settings.band_edges_hz : DEFAULTS.band_edges_hz;
        for (i = 0; i < WIDTH; i++) { hz[i] = axisHz(i, top); }
        for (i = 0; i < edges.length; i++) {
            edge = edges[i];
            lo = 0;
            hi = WIDTH;
            while (lo < hi) {
                mid = lo + ((hi - lo) >> 1);
                if (hz[mid] < edge) { lo = mid + 1; } else { hi = mid; }
            }
            cuts.push(lo);
        }
        cuts.push(WIDTH);
        for (i = 0; i < cuts.length - 1; i++) {
            out.push({ start: cuts[i], end: Math.max(cuts[i + 1], cuts[i] + 1) });
        }
        return out;
    };

    // ---- the transform
    // A radix 2 FFT for exactly 1024 points. Its tables are made on first use.
    var tables = null;

    function fftTables() {
        if (tables) { return tables; }
        var n = FFT_SIZE, half = n >> 1, i, b, r;
        var cos = new Float64Array(half), sin = new Float64Array(half), rev = new Uint16Array(n);
        for (i = 0; i < half; i++) {
            cos[i] = Math.cos(TAU * i / n);
            sin[i] = Math.sin(TAU * i / n);
        }
        for (i = 0; i < n; i++) {
            r = 0;
            for (b = 0; b < 10; b++) { r = (r << 1) | ((i >> b) & 1); }
            rev[i] = r;
        }
        // The Hann window with numpy.hanning's own formula, then kept in single precision
        // like the engine keeps it.
        var win = new Float32Array(n);
        for (i = 0; i < n; i++) { win[i] = 0.5 + 0.5 * Math.cos(Math.PI * (2 * i + 1 - n) / (n - 1)); }
        tables = { cos: cos, sin: sin, rev: rev, win: win, re: new Float64Array(n), im: new Float64Array(n) };
        return tables;
    }

    // x: Float32Array(1024). out: Float32Array(513), the size of each frequency from 0 to 22050 Hz.
    function fftMagInto(x, out) {
        var t = fftTables(), n = FFT_SIZE, re = t.re, im = t.im, cos = t.cos, sin = t.sin, rev = t.rev, win = t.win;
        var i, size, half, stride, start, j, k, a, b, wr, wi, xr, xi;
        // the windowed sample is rounded to single precision before the transform, as on the suit
        for (i = 0; i < n; i++) {
            re[rev[i]] = f32(x[i] * win[i]);
            im[i] = 0;
        }
        for (size = 2; size <= n; size <<= 1) {
            half = size >> 1;
            stride = n / size;
            for (start = 0; start < n; start += size) {
                for (j = 0, k = 0; j < half; j++, k += stride) {
                    wr = cos[k];
                    wi = -sin[k];
                    a = start + j;
                    b = a + half;
                    xr = re[b] * wr - im[b] * wi;
                    xi = re[b] * wi + im[b] * wr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                }
            }
        }
        for (i = 0; i <= n >> 1; i++) { out[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]); }
        return out;
    }

    // Puts the newest 1024 samples of `samples` into x, oldest first. Nothing at all counts
    // as silence, and so does whatever is missing at the old end.
    function takeBlock(samples, x) {
        var n = samples ? samples.length : 0, i, from;
        if (!n) { x.fill(0); return x; }
        if (n >= FFT_SIZE) {
            from = n - FFT_SIZE;
            for (i = 0; i < FFT_SIZE; i++) { x[i] = samples[from + i]; }
        } else {
            from = FFT_SIZE - n;
            x.fill(0, 0, from);
            for (i = 0; i < n; i++) { x[from + i] = samples[i]; }
        }
        return x;
    }

    // |rfft(samples * hanning(1024))| as numpy gives it: 513 values.
    audio.fftMag = function (samples) {
        return fftMagInto(takeBlock(samples, new Float32Array(FFT_SIZE)), new Float32Array(FFT_SIZE / 2 + 1));
    };

    // ---- the chain, one object per suit
    function Spectrum(settings) {
        // 512 spectrum values then 512 waveform values. Always the same array, updated in place.
        this.texture = new Float32Array(2 * WIDTH);
        this._x = new Float32Array(FFT_SIZE);
        this._mag = new Float32Array(FFT_SIZE / 2 + 1);
        this._m = new Float32Array(WIDTH);
        this._floor = new Float32Array(WIDTH);
        this.settings = null;
        this.bins = null;
        this.bands = null;
        this.peaks = new Float32Array(0);
        this.setSettings(settings);
        this.reset();
    }

    // Back to how the engine starts: an empty spectrum, a flat waveform, nothing learnt yet.
    Spectrum.prototype.reset = function () {
        this._clearChain();
        this._base = null;
        this._next = 0;
        this._last = 0;
    };

    Spectrum.prototype._clearChain = function () {
        this.texture.fill(0, 0, WIDTH);
        this.texture.fill(0.5, WIDTH);
        this._hasFloor = false;
        this.peaks.fill(0);
    };

    // New values for the chain. Gain, smoothing and the other plain numbers change on the
    // fly, like the engine's live gain and damping. A new frequency axis or new bands start
    // the chain from scratch, since every texel then means something else.
    Spectrum.prototype.setSettings = function (settings) {
        var s = audio.settingsFromConfig(settings), old = this.settings;
        var bins = audio.texelBins(s), bands = audio.bandSlices(s), same = !!old, i;
        if (same) {
            same = bands.length === this.bands.length;
            for (i = 0; same && i < bands.length; i++) {
                same = bands[i].start === this.bands[i].start && bands[i].end === this.bands[i].end;
            }
            for (i = 0; same && i < WIDTH; i++) { same = bins[i] === this.bins[i]; }
        }
        this.settings = s;
        this.bins = bins;
        this.bands = bands;
        // every number goes to single precision before it meets the spectrum, as numpy does it
        this._c = {
            noiseFilter: s.noise_filter,
            autoGain: s.auto_gain,
            ref: f32(s.ref_level),
            minGain: f32(s.min_gain),
            maxGain: f32(s.max_gain),
            attack: f32(s.peak_attack),
            release: f32(s.peak_release),
            gate: f32(s.noise_gate),
            jump: f32(s.max_peak_jump),
            smooth: f32(s.smooth_factor),
            fresh: f32(1.0 - s.smooth_factor),
            floorKeep: f32(1.0 - FLOOR_RATE),
            floorTake: f32(FLOOR_RATE)
        };
        if (!same) {
            this.peaks = new Float32Array(bands.length);
            this._clearChain();
        } else if (old.noise_filter !== s.noise_filter) {
            this._hasFloor = false;
        }
    };

    // One look at the sound: the newest 1024 samples in, the texture out.
    // The steps and their order are the engine's.
    Spectrum.prototype.process = function (samples) {
        var c = this._c, x = this._x, mag = this._mag, m = this._m, tex = this.texture;
        var bins = this.bins, bands = this.bands, peaks = this.peaks, floor = this._floor;
        var i, b, lo, hi, v, peak, ps, cap, gain;

        // window, transform, sizes of the 512 lowest frequencies, then the log axis pick
        takeBlock(samples, x);
        fftMagInto(x, mag);
        for (i = 0; i < WIDTH; i++) { m[i] = mag[bins[i]]; }

        // noise floor: a slow average of what is always there, taken away
        if (c.noiseFilter) {
            if (!this._hasFloor) {
                floor.set(m);
                this._hasFloor = true;
            } else {
                for (i = 0; i < WIDTH; i++) { floor[i] = f32(floor[i] * c.floorKeep) + f32(m[i] * c.floorTake); }
            }
            for (i = 0; i < WIDTH; i++) {
                v = f32(m[i] - floor[i]);
                m[i] = v > 0 || v !== v ? v : 0;
            }
        }

        for (i = 0; i < WIDTH; i++) { m[i] = m[i] / c.ref; }

        if (c.autoGain) {
            // each band follows its own loudest value and is scaled so that this one reaches 1
            for (b = 0; b < bands.length; b++) {
                lo = bands[b].start;
                hi = bands[b].end > WIDTH ? WIDTH : bands[b].end;
                peak = 0;
                if (hi > lo) {
                    peak = m[lo];
                    for (i = lo + 1; i < hi && peak === peak; i++) {
                        v = m[i];
                        if (v > peak || v !== v) { peak = v; }
                    }
                }
                if (!isFinite(peak)) { peak = 0; }
                ps = peaks[b];
                // one loud frame can pull the follower up by max_peak_jump at most
                cap = f32(ps + c.jump);
                if (cap < peak) { peak = cap; }
                ps = f32(ps + f32(f32(peak - ps) * (peak > ps ? c.attack : c.release)));
                peaks[b] = ps;
                // a band with next to nothing in it is left alone instead of being blown up
                if (ps > c.gate) {
                    gain = f32(1.0 / ps);
                    if (gain < c.minGain) { gain = c.minGain; }
                    if (gain > c.maxGain) { gain = c.maxGain; }
                } else {
                    gain = c.minGain;
                }
                for (i = lo; i < hi; i++) { m[i] = m[i] * gain; }
            }
        } else {
            for (i = 0; i < WIDTH; i++) { m[i] = m[i] * c.minGain; }
        }

        // clip to 0..1, then blend with the last frame
        for (i = 0; i < WIDTH; i++) {
            v = m[i];
            v = v < 0 ? 0 : (v > 1 ? 1 : v);
            tex[i] = f32(tex[i] * c.smooth) + f32(v * c.fresh);
        }

        // waveform row: the newest 512 samples, moved from -1..1 to 0..1
        for (i = 0; i < WIDTH; i++) {
            v = f32(x[WIDTH + i] + 1.0) * 0.5;
            tex[WIDTH + i] = v < 0 ? 0 : (v > 1 ? 1 : v);
        }
        return tex;
    };

    // Runs the looks that came due since the last call, 60 per second of the clock that is
    // passed in. readFn(t) gives the 1024 samples the suit would hold at time t, or null for
    // silence. Each look reads at its own time, so when the page draws slower than 60 times a
    // second the looks in between still see the right samples. After a long gap only the
    // newest 6 are run. Returns how many it ran.
    Spectrum.prototype.advance = function (nowSeconds, readFn) {
        if (!isNumber(nowSeconds)) { return 0; }
        if (this._base === null || nowSeconds < this._last) {
            // first call, or the clock was wound back: the beat of the looks starts again here
            this._base = nowSeconds;
            this._next = 0;
        }
        this._last = nowSeconds;
        var newest = Math.floor((nowSeconds - this._base) * PROCESS_HZ + 1e-7);
        var ran = 0;
        if (newest - this._next + 1 > MAX_STEPS) { this._next = newest - MAX_STEPS + 1; }
        // the count is checked as well, so a clock value too big to count with cannot spin here
        while (this._next <= newest && ran < MAX_STEPS) {
            this.process(typeof readFn === 'function' ? readFn(this._base + this._next / PROCESS_HZ) : null);
            this._next += 1;
            ran += 1;
        }
        return ran;
    };

    audio.Spectrum = Spectrum;

    // ---- small sample helpers

    // 1024 samples of a sound that goes round and round, from sample number `start`
    // (any whole number, negative ones count back from the end), times `gain`.
    audio.loopBlock = function (samples, start, out, gain) {
        var n = samples ? samples.length : 0, g = gain === undefined ? 1 : gain, p, i;
        out = out || new Float32Array(FFT_SIZE);
        if (!n) { out.fill(0); return out; }
        p = mod(start, n);
        for (i = 0; i < out.length; i++) {
            out[i] = samples[p] * g;
            if (++p === n) { p = 0; }
        }
        return out;
    };

    // The same sound at another sample rate, straight lines between the samples.
    audio.resampleLinear = function (input, fromRate, toRate) {
        if (!(fromRate > 0) || !(toRate > 0) || fromRate === toRate) { return new Float32Array(input); }
        var n = Math.floor(input.length * toRate / fromRate), out = new Float32Array(n);
        var step = fromRate / toRate, last = input.length - 1, i, pos, k, a;
        for (i = 0; i < n; i++) {
            pos = i * step;
            k = Math.floor(pos);
            a = input[k];
            out[i] = k < last ? a + (input[k + 1] - a) * (pos - k) : a;
        }
        return out;
    };

    // The newest 1024 samples at 44100 Hz out of a recording made at another rate.
    // The last sample of both lines up. What lies before the recording is silence.
    audio.newestBlock = function (input, fromRate, out) {
        var step = fromRate > 0 ? fromRate / RATE : 1, last = input.length - 1, i, pos, k;
        out = out || new Float32Array(FFT_SIZE);
        for (i = 0; i < FFT_SIZE; i++) {
            pos = last - (FFT_SIZE - 1 - i) * step;
            if (pos < 0) { out[i] = 0; continue; }
            k = Math.floor(pos);
            out[i] = k < last ? input[k] + (input[k + 1] - input[k]) * (pos - k) : input[last];
        }
        return out;
    };

    // ---- how loud it is

    // How loud the sounds from lowHz to highHz are in a spectrum row that ends at topHz.
    // The same sum as loud() of kit.js, so this is what a layer that follows the sound gets.
    audio.loudness = function (row, lowHz, highHz, topHz) {
        var span = Math.log(topHz / LOW_HZ), a = Math.log(lowHz / LOW_HZ) / span, b = Math.log(highHz / LOW_HZ) / span;
        var sum = 0, i, at, k;
        for (i = 0; i < 6; i++) {
            at = SM.util.clamp(SM.util.lerp(a, b, (i + 0.5) / 6), 0, 1) * (WIDTH - 1);
            k = Math.floor(at);
            sum += SM.util.lerp(row[k], row[Math.min(k + 1, WIDTH - 1)], at - k);
        }
        return sum / 6;
    };

    // the low, mid and high sounds, split where the signals of kit.js split them
    audio.bars = function (row, topHz) {
        return [audio.loudness(row, 45, 150, topHz), audio.loudness(row, 150, 800, topHz), audio.loudness(row, 800, topHz, topHz)];
    };

    // The gain that suits a sound file. The one in config.yaml is for a microphone, and a
    // file is a lot louder than what that hears: with the same gain the bars sit at full and
    // nothing moves anymore. In a loud place you turn down Audio Gain on the page of the suit,
    // and this finds where to. The loudest of the three bars then gets to the top on the
    // strong beats of the loudest part, and has room to move the rest of the time.
    // It only ever turns down, so a quiet file stays quiet.
    var PART_SECONDS = 10, MAX_PARTS = 24;     // a long file is cut into 24 longer parts
    var PART_LOOKS = 128;                      // blocks looked at in each part
    var AT_THE_TOP = 0.25;                     // how much of the loudest part may reach the top
    var UNEVEN = 0.6180339887;                 // uneven steps, so the looks never fall in with the beat

    audio.gainFor = function (samples, settings) {
        var s = audio.settingsFromConfig(settings), bins = audio.texelBins(s);
        var blocks = samples ? Math.floor(samples.length / FFT_SIZE) : 0;
        var parts = SM.util.clamp(Math.round(blocks * audio.BLOCK_SECONDS / PART_SECONDS), 1, MAX_PARTS);
        var mag = new Float32Array(FFT_SIZE / 2 + 1), row = new Float32Array(WIDTH), sizes = new Float64Array(PART_LOOKS);
        var loudest = 0, p, k, i, at;
        if (!blocks) { return s.min_gain; }
        for (p = 0; p < parts; p++) {
            for (k = 0; k < PART_LOOKS; k++) {
                at = Math.floor((p + (k + k * UNEVEN % 1) / PART_LOOKS) / parts * blocks) * FFT_SIZE;
                fftMagInto(samples.subarray(at, at + FFT_SIZE), mag);
                for (i = 0; i < WIDTH; i++) { row[i] = mag[bins[i]] / s.ref_level; }
                sizes[k] = Math.max.apply(null, audio.bars(row, s.max_freq_hz));
            }
            sizes.sort();
            loudest = Math.max(loudest, sizes[Math.floor(PART_LOOKS * (1 - AT_THE_TOP))]);
        }
        return isFinite(loudest) && loudest * s.min_gain > 1 ? 1 / loudest : s.min_gain;
    };

    // ---- the test music
    // Four bars of a simple club loop, every sample worked out here. A drum machine in
    // miniature: each sound is drawn once into its own little buffer and then stamped where
    // the pattern wants it. Stamps that run past the end carry on at the start, which is
    // what makes the loop close without a click.
    var BPM_DEFAULT = 120, BPM_MIN = 40, BPM_MAX = 220;
    var KICK_HIGH = 112.0;     // Hz, where the kick's pitch starts
    var KICK_LOW = 47.0;       // Hz, where it lands
    var KICK_FALL = 0.05;      // seconds the pitch takes to drop most of the way
    var BASS_FLOOR = 160.0;    // Hz. The bass keeps its overtones above this, so the low sounds belong to the kick.

    function cleanBpm(v) {
        return isNumber(v) ? SM.util.clamp(v, BPM_MIN, BPM_MAX) : BPM_DEFAULT;
    }

    function cleanBars(v) {
        return isNumber(v) ? SM.util.clamp(Math.round(v), 1, 16) : 4;
    }

    // a small repeatable noise source, -1..1, the same on every machine
    function noiseSource(seed) {
        var s = seed >>> 0;
        return function () {
            s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
            return s / 2147483648 - 1;
        };
    }

    function easeIn(t, len) { return t >= len ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * t / len); }
    // 1 at the start, 0 at the end, flat at both
    function easeOut(u) { var k = 1 - u * u; return u >= 1 ? 0 : k * k; }

    // the usual two pole filter, as a band pass or a high pass, run over a buffer in place
    function filter(buf, kind, freq, q) {
        var w = TAU * freq / RATE, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
        var a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al, b0, b1, b2;
        if (kind === 'band') {
            b0 = al;
            b1 = 0;
            b2 = -al;
        } else {
            b0 = (1 + cs) / 2;
            b1 = -(1 + cs);
            b2 = b0;
        }
        var x1 = 0, x2 = 0, y1 = 0, y2 = 0, i, x, y;
        for (i = 0; i < buf.length; i++) {
            x = buf[i];
            y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
            x2 = x1;
            x1 = x;
            y2 = y1;
            y1 = y;
            buf[i] = y;
        }
    }

    // loudest sample becomes 1, and the last few samples are eased to nothing
    function finishVoice(buf) {
        var peak = 0, n = buf.length, tail = Math.min(96, n), i;
        for (i = 0; i < tail; i++) { buf[n - 1 - i] *= i / tail; }
        for (i = 0; i < n; i++) { if (Math.abs(buf[i]) > peak) { peak = Math.abs(buf[i]); } }
        if (peak > 0) { for (i = 0; i < n; i++) { buf[i] /= peak; } }
        return buf;
    }

    // Kick: a plain sine whose pitch drops from 112 to 47 Hz, so nearly all of it sits
    // between 45 and 110 Hz, with a tiny click on top so small speakers have something to
    // show. It is over well before the next beat, which is what lets "the low sounds" fall
    // back to nothing between two kicks.
    function makeKick(beatLen) {
        var len = Math.floor(Math.min(0.62 * beatLen, 0.4 * RATE)), out = new Float64Array(len);
        var decay = Math.min(0.085, 0.3 * len / RATE), i, t, ph;
        for (i = 0; i < len; i++) {
            t = i / RATE;
            ph = TAU * (KICK_LOW * t + (KICK_HIGH - KICK_LOW) * KICK_FALL * (1 - Math.exp(-t / KICK_FALL)));
            out[i] = Math.sin(ph) * Math.exp(-t / decay) * easeOut(i / len)
                + 0.1 * Math.sin(TAU * 1900 * t) * Math.exp(-t / 0.0025);
        }
        return finishVoice(out);
    }

    // Bass: a short pluck. It is built from the overtones of a low note only, from 160 Hz up.
    // The ear still hears the low note, the spectrum shows it among the middle sounds.
    function makeBass(freq, beatLen) {
        var gate = Math.min(0.2 * beatLen, 0.15 * RATE), rel = Math.min(0.05 * beatLen, 0.03 * RATE);
        var len = Math.floor(gate + rel), out = new Float64Array(len);
        var first = Math.ceil(BASS_FLOOR / freq), i, k, t, s;
        for (i = 0; i < len; i++) {
            t = i / RATE;
            s = 0;
            for (k = 0; k < 6; k++) {
                s += Math.sin(TAU * (first + k) * freq * t) * Math.exp(-7 * k * t) / (1 + 0.5 * k);
            }
            out[i] = s * easeIn(t, 0.004) * Math.exp(-t / 0.12) * (i > gate ? easeOut((i - gate) / rel) : 1);
        }
        return finishVoice(out);
    }

    // Lead: a bright pluck, one sine bending another, that mellows as it fades.
    function makeLead(freq, beatLen) {
        var len = Math.floor(Math.min(0.7 * beatLen, 0.32 * RATE)), out = new Float64Array(len), i, t, bend;
        for (i = 0; i < len; i++) {
            t = i / RATE;
            bend = 0.35 + 2.0 * Math.exp(-t / 0.045);
            out[i] = Math.sin(TAU * freq * t + bend * Math.sin(TAU * 2 * freq * t))
                * easeIn(t, 0.003) * Math.exp(-t / 0.13) * easeOut(i / len);
        }
        return finishVoice(out);
    }

    // Clap: three quick slaps of noise and a tail, kept to the band where hands clap.
    function makeClap() {
        var len = Math.floor(0.17 * RATE), out = new Float64Array(len), rnd = noiseSource(0x51ed270b), i, t, env;
        for (i = 0; i < len; i++) {
            t = i / RATE;
            env = t < 0.03 ? Math.exp(-(t % 0.01) / 0.0035) : Math.exp(-(t - 0.03) / 0.04);
            out[i] = rnd() * env * easeOut(i / len);
        }
        filter(out, 'band', 1250, 0.9);
        filter(out, 'high', 600, 0.7);
        return finishVoice(out);
    }

    // Closed hat: a hiss and a handful of metallic tones that die away at once.
    function makeHat() {
        var len = Math.floor(0.075 * RATE), hiss = new Float64Array(len), out = new Float64Array(len);
        var tones = [3210, 4350, 5390, 6730, 8170, 9410], rnd = noiseSource(0x2545f491), i, k, t, s;
        for (i = 0; i < len; i++) { hiss[i] = rnd() * Math.exp(-(i / RATE) / 0.014); }
        filter(hiss, 'high', 2500, 0.8);
        for (i = 0; i < len; i++) {
            t = i / RATE;
            s = 0;
            for (k = 0; k < tones.length; k++) { s += Math.sin(TAU * tones[k] * t); }
            out[i] = (0.7 * hiss[i] + 0.09 * s * Math.exp(-t / 0.016)) * easeIn(t, 0.001) * easeOut(i / len);
        }
        return finishVoice(out);
    }

    // stamps a sound into the loop at sample `at`, carrying on at the start when it runs off the end
    function stamp(mix, voice, at, gain) {
        var n = mix.length, p = mod(Math.round(at), n), i;
        for (i = 0; i < voice.length; i++) {
            mix[p] += gain * voice[i];
            if (++p === n) { p = 0; }
        }
    }

    // semitones above the A next to middle C, as Hz
    function note(semitones) { return 440 * Math.pow(2, semitones / 12); }

    // The four bar phrase. Bass roots: A, A, F, G, two octaves under the lead.
    // The lead only plays in the second half and ends on a note that asks for the start again.
    var BASS_ROOTS = [note(-36), note(-36), note(-40), note(-38)];
    var LEAD_STEPS = [0, 3, 6, 8, 11, 14];          // in sixteenth notes
    var LEAD_NOTES = [null, null, [8, 3, 0, 8, 3, 0], [10, 5, 2, 10, 5, 7]];

    // {bpm, bars} -> {samples, sampleRate, bpm, bars, beats, seconds, beatSamples}
    // The same numbers always give the same samples. The loudest sample is 0.8.
    audio.makeTestMusic = function (opts) {
        opts = opts || {};
        var bpm = cleanBpm(opts.bpm), bars = cleanBars(opts.bars), beats = bars * 4;
        var length = Math.round(beats * 60 / bpm * RATE);
        var beatLen = length / beats;
        var mix = new Float64Array(length), samples = new Float32Array(length);
        var kick = makeKick(beatLen), clap = makeClap(), hat = makeHat();
        var bassNotes = {}, leadNotes = {};
        var bar, b, beat, phrase, root, freq, n, at, peak, i;

        function bass(f) { return bassNotes[f] || (bassNotes[f] = makeBass(f, beatLen)); }
        function lead(f) { return leadNotes[f] || (leadNotes[f] = makeLead(f, beatLen)); }

        for (bar = 0; bar < bars; bar++) {
            // a loop shorter than four bars keeps the end of the phrase, where the lead is
            phrase = (bar + (bars < 4 ? 4 - bars : 0)) % 4;
            root = BASS_ROOTS[phrase];
            for (b = 0; b < 4; b++) {
                beat = bar * 4 + b;
                stamp(mix, kick, beat * beatLen, 1.0);
                if (b === 1 || b === 3) { stamp(mix, clap, beat * beatLen, 0.5); }
                stamp(mix, hat, (beat + 0.5) * beatLen, b % 2 ? 0.3 : 0.2);
                // the bass answers the kick on the off beat, the last one of the bar an octave up
                stamp(mix, bass(b === 3 ? 2 * root : root), (beat + 0.5) * beatLen, 0.38);
            }
            if (LEAD_NOTES[phrase]) {
                for (n = 0; n < LEAD_STEPS.length; n++) {
                    freq = note(LEAD_NOTES[phrase][n]);
                    at = (bar * 4 + LEAD_STEPS[n] / 4) * beatLen;
                    stamp(mix, lead(freq), at, 0.26);
                    // two echoes, three sixteenths apart
                    stamp(mix, lead(freq), at + 0.75 * beatLen, 0.11);
                    stamp(mix, lead(freq), at + 1.5 * beatLen, 0.05);
                }
            }
        }

        peak = 0;
        for (i = 0; i < length; i++) { if (Math.abs(mix[i]) > peak) { peak = Math.abs(mix[i]); } }
        for (i = 0; i < length; i++) { samples[i] = peak > 0 ? 0.8 * mix[i] / peak : 0; }
        return {
            samples: samples,
            sampleRate: RATE,
            bpm: bpm,
            bars: bars,
            beats: beats,
            seconds: length / RATE,
            beatSamples: beatLen
        };
    };

    // ---- the sound sources of the page
    var MODES = ['off', 'music', 'mic', 'file'];
    var DRIFT_LIMIT = 0.06;                    // seconds the speakers may be off before they are started again
    var FADE = 0.012;                          // seconds, so starting and stopping does not click
    var MAX_FILE_BYTES = 96 * 1024 * 1024;
    // How loud the suit's microphone hears the music and the files, next to full scale.
    // 1 hands the samples over as they are. A microphone in a quiet room hears far less,
    // source.setLevel is there to try that.
    var DEFAULT_LEVEL = 1;

    audio.DEFAULT_LEVEL = DEFAULT_LEVEL;

    // env is only for tests: {AudioContext, OfflineAudioContext, mediaDevices, document}.
    // A key that is given wins over the browser's own, null stands for "this browser has none".
    audio.createSource = function (env) {
        env = env || {};
        function pick(name, fallback) { return has(env, name) ? env[name] : fallback; }
        var Ctx = pick('AudioContext', root.AudioContext || root.webkitAudioContext);
        var OfflineCtx = pick('OfflineAudioContext', root.OfflineAudioContext || root.webkitOfflineAudioContext);
        var devices = pick('mediaDevices', root.navigator ? root.navigator.mediaDevices : undefined);
        var doc = pick('document', root.document);

        var emitter = new SM.Emitter();
        var state = { mode: 'off', error: null, bpm: null, level: DEFAULT_LEVEL, volume: 0, file: null, seconds: null };
        var source = { state: state };

        var musicBpm = BPM_DEFAULT, music = null;      // the loop, made the first time it is needed
        var fileSamples = null;                        // the loaded file, mono at 44100 Hz
        var origin = null, lastClock = null;           // origin: the clock value at which the song is at its start
        var block = new Float32Array(FFT_SIZE), blockOf = null, blockAt = 0, blockGain = 0;
        var modeRequest = 0, fileRequest = 0;
        var player = null;                             // the speakers: {ctx, master, node, env, ...}
        var mic = null;                                // the microphone: {ctx, stream, input, analyser, ...}
        var errorAbout = null;                         // what state.error is about: 'mode', 'file' or 'sound'
        var disposed = false;

        function changed() { emitter.emit('change', state); }

        function fail(about, key, vars) {
            errorAbout = about;
            state.error = SM.t(key, vars);
            changed();
        }

        // A thing that works again takes its own complaint away, and nobody else's.
        // Says whether there was one to take away.
        function settle(about) {
            if (errorAbout !== about) { return false; }
            errorAbout = null;
            state.error = null;
            return true;
        }

        function quiet(promise) {
            if (promise && typeof promise.catch === 'function') { promise.catch(function () { return null; }); }
        }

        function ensureMusic() {
            if (!music) { music = audio.makeTestMusic({ bpm: musicBpm }); }
            return music;
        }

        function currentSamples() {
            if (state.mode === 'music') { return ensureMusic().samples; }
            if (state.mode === 'file') { return fileSamples; }
            return null;
        }

        // the first clock value the source hears is where the song starts
        function touch(clockSeconds) {
            if (origin === null) { origin = clockSeconds; }
            lastClock = clockSeconds;
        }

        // ---- the speakers
        function ensurePlayer() {
            if (player) { return player; }
            if (!Ctx) { return null; }
            var ctx, master;
            try {
                try { ctx = new Ctx({ sampleRate: RATE }); } catch (e) { ctx = new Ctx(); }
                master = ctx.createGain();
                master.gain.value = state.volume;
                master.connect(ctx.destination);
            } catch (e2) {
                return null;
            }
            player = { ctx: ctx, master: master, node: null, env: null, samples: null, buffer: null,
                anchor: 0, startedAt: 0, seen: 0, rate: 1, broken: null };
            return player;
        }

        // browsers keep a page silent until the person has clicked or typed, this asks again
        function wake(ctx) {
            if (ctx.state === 'running' || typeof ctx.resume !== 'function') { return; }
            try { quiet(ctx.resume()); } catch (e) { return; }
        }

        function stopNode() {
            if (!player || !player.node) { return; }
            var node = player.node, env = player.env, t = player.ctx.currentTime;
            player.node = null;
            player.env = null;
            try {
                env.gain.cancelScheduledValues(t);
                env.gain.setValueAtTime(env.gain.value, t);
                env.gain.linearRampToValueAtTime(0, t + FADE);
                node.stop(t + FADE + 0.005);
            } catch (e) {
                try { node.stop(); } catch (e2) { return; }
            }
        }

        // how long the sound takes from the browser to the ear, when the browser tells
        function outputDelay(ctx) {
            var d = ctx.outputLatency;
            return isNumber(d) && d > 0 ? Math.min(d, 0.5) : 0;
        }

        // starts the loop so that `want` (seconds into the loop) is what is heard right now
        function startNode(p, samples, want, rate) {
            stopNode();
            var ctx = p.ctx, duration = samples.length / RATE, t = ctx.currentTime, buffer;
            if (p.samples !== samples) {
                // a new loop or file: hand it to the browser once
                buffer = ctx.createBuffer(1, samples.length, RATE);
                if (typeof buffer.copyToChannel === 'function') {
                    buffer.copyToChannel(samples, 0);
                } else {
                    buffer.getChannelData(0).set(samples);
                }
                p.samples = samples;
                p.buffer = buffer;
            }
            var node = ctx.createBufferSource(), env = ctx.createGain();
            node.buffer = p.buffer;
            node.loop = true;
            node.playbackRate.value = rate;
            env.gain.setValueAtTime(0, t);
            env.gain.linearRampToValueAtTime(1, t + FADE);
            node.connect(env);
            env.connect(p.master);
            node.onended = function () {
                try {
                    node.disconnect();
                    env.disconnect();
                } catch (e) {
                    return;
                }
            };
            node.start(0, mod(want + outputDelay(ctx) * rate, duration));
            p.node = node;
            p.env = env;
            p.anchor = want;
            p.startedAt = t;
            p.seen = t;
            p.rate = rate;
        }

        // ---- the microphone
        function stopStream(stream) {
            try {
                stream.getTracks().forEach(function (track) { track.stop(); });
            } catch (e) {
                return;
            }
        }

        function closeMic() {
            if (!mic) { return; }
            var m = mic;
            mic = null;
            try { m.input.disconnect(); } catch (e) { m.input = null; }
            stopStream(m.stream);
            try { quiet(m.ctx.close()); } catch (e2) { m.ctx = null; }
        }

        // Wires the stream to a node that hands out the newest samples. A context at 44100 Hz
        // is asked for first. Some browsers refuse to mix rates and then get their own rate,
        // which newestBlock brings back to 44100 afterwards.
        function attachMic(stream) {
            var ctx = null, input = null, analyser, sink, size, need, attempt;
            for (attempt = 0; attempt < 2 && !input; attempt++) {
                try {
                    ctx = attempt === 0 ? new Ctx({ sampleRate: RATE }) : new Ctx();
                    input = ctx.createMediaStreamSource(stream);
                } catch (e) {
                    if (ctx && typeof ctx.close === 'function') {
                        try { quiet(ctx.close()); } catch (e2) { ctx = null; }
                    }
                    ctx = null;
                    input = null;
                }
            }
            if (!input) { throw new Error('no microphone node'); }
            analyser = ctx.createAnalyser();
            need = Math.ceil((FFT_SIZE - 1) * ctx.sampleRate / RATE) + 1;
            size = FFT_SIZE;
            while (size < need && size < 32768) { size *= 2; }
            analyser.fftSize = size;
            analyser.smoothingTimeConstant = 0;
            input.connect(analyser);
            try {
                // Some browsers only run what leads to the speakers. This end is silent,
                // the microphone is never played back.
                sink = ctx.createGain();
                sink.gain.value = 0;
                analyser.connect(sink);
                sink.connect(ctx.destination);
            } catch (e3) {
                sink = null;
            }
            wake(ctx);
            mic = { ctx: ctx, stream: stream, input: input, analyser: analyser, raw: new Float32Array(size),
                bytes: null, block: new Float32Array(FFT_SIZE), index: null, ready: false };
        }

        function micMessage(err) {
            var name = err && err.name;
            if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') { return 'audio.micDenied'; }
            if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') { return 'audio.micNone'; }
            if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') { return 'audio.micBusy'; }
            return 'audio.micFailed';
        }

        // resolves when the microphone runs or when it is clear why it does not. Never rejects.
        function openMic(token) {
            var asked;
            if (!Ctx || !devices || typeof devices.getUserMedia !== 'function') {
                fail('mode', 'audio.micMissing');
                return Promise.resolve();
            }
            try {
                // plain sound, the way the suit's own microphone hears it
                asked = devices.getUserMedia({
                    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
                    video: false
                });
            } catch (e) {
                asked = Promise.reject(e);
            }
            return Promise.resolve(asked).then(function (stream) {
                var tracks;
                if (token !== modeRequest || disposed) {
                    // the person moved on while the browser was still asking
                    stopStream(stream);
                    return;
                }
                try {
                    attachMic(stream);
                } catch (e) {
                    stopStream(stream);
                    fail('mode', 'audio.micFailed');
                    return;
                }
                tracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : [];
                if (tracks[0] && typeof tracks[0].addEventListener === 'function') {
                    tracks[0].addEventListener('ended', function () {
                        if (!mic || mic.stream !== stream) { return; }
                        closeMic();
                        fail('mode', 'audio.micStopped');
                    });
                }
                changed();
            }, function (err) {
                if (token === modeRequest && !disposed) { fail('mode', micMessage(err)); }
            });
        }

        // The suit's buffer only changes when a block of 1024 samples has come in, so the
        // newest samples are only fetched when the sound card's own clock has passed a block.
        function readMic() {
            if (!mic) { return null; }
            var index = Math.floor(mic.ctx.currentTime * RATE / FFT_SIZE), i;
            if (index !== mic.index) {
                mic.index = index;
                if (typeof mic.analyser.getFloatTimeDomainData === 'function') {
                    mic.analyser.getFloatTimeDomainData(mic.raw);
                } else {
                    mic.bytes = mic.bytes || new Uint8Array(mic.raw.length);
                    mic.analyser.getByteTimeDomainData(mic.bytes);
                    for (i = 0; i < mic.raw.length; i++) { mic.raw[i] = (mic.bytes[i] - 128) / 128; }
                }
                audio.newestBlock(mic.raw, mic.ctx.sampleRate, mic.block);
                mic.ready = true;
            }
            return mic.ready ? mic.block : null;
        }

        // ---- sound files
        function readBytes(file) {
            if (file instanceof ArrayBuffer) { return Promise.resolve(file); }
            if (typeof file.arrayBuffer === 'function') { return file.arrayBuffer(); }
            return new Promise(function (resolve, reject) {
                var reader = new root.FileReader();
                reader.onload = function () { resolve(reader.result); };
                reader.onerror = function () { reject(reader.error); };
                reader.readAsArrayBuffer(file);
            });
        }

        // a context to decode with. One that makes no sound is enough and needs no click first.
        function decoder() {
            if (OfflineCtx) {
                try { return new OfflineCtx(1, 1, RATE); } catch (e) { OfflineCtx = null; }
            }
            var p = ensurePlayer();
            return p ? p.ctx : null;
        }

        // browsers old and new: some hand back a promise, some only call back
        function decode(ctx, bytes) {
            return new Promise(function (resolve, reject) {
                var done = false, p;
                function ok(buffer) {
                    if (done) { return; }
                    done = true;
                    resolve(buffer);
                }
                function bad(err) {
                    if (done) { return; }
                    done = true;
                    reject(err || new Error('decode'));
                }
                try { p = ctx.decodeAudioData(bytes, ok, bad); } catch (e) { bad(e); return; }
                if (p && typeof p.then === 'function') { p.then(ok, bad); }
            });
        }

        function toMono(buffer) {
            var channels = buffer.numberOfChannels, n = buffer.length, out = new Float32Array(n), c, i, data;
            for (c = 0; c < channels; c++) {
                data = buffer.getChannelData(c);
                for (i = 0; i < n; i++) { out[i] += data[i] / channels; }
            }
            return out;
        }

        // ---- what the page calls

        // 'change' fires with the state whenever something in it moved. on() hands back a
        // function that stops the listening again.
        source.on = function (name, fn) { return emitter.on(name, fn); };
        source.off = function (name, fn) { emitter.off(name, fn); };

        // 'off' | 'music' | 'mic' | 'file'. The promise always resolves, with the state.
        // When something is in the way, state.error says what in a plain sentence.
        source.setMode = function (mode) {
            var token = ++modeRequest;
            if (disposed) { return Promise.resolve(state); }
            if (MODES.indexOf(mode) < 0) { mode = 'off'; }
            if (mode === state.mode && (mode === 'off' || mode === 'music' || (mode === 'file' && fileSamples))) {
                // already there. Asking for the microphone again is different, that tries it again.
                return Promise.resolve(state);
            }
            stopNode();
            closeMic();
            state.mode = mode;
            state.bpm = null;
            state.error = null;
            errorAbout = null;
            // the song starts at its start, at the next clock value that comes by
            origin = null;
            blockOf = null;
            if (mode === 'mic') {
                changed();
                return openMic(token).then(function () { return state; });
            }
            if (mode === 'music') {
                ensureMusic();
                state.bpm = musicBpm;
            } else if (mode === 'file' && !fileSamples) {
                fail('mode', 'audio.noFile');
                return Promise.resolve(state);
            }
            changed();
            return Promise.resolve(state);
        };

        // A new tempo for the test music. The loop is made again and the song stays on the
        // beat it was on, so nothing jumps while a tempo slider is dragged.
        source.setMusic = function (opts) {
            var bpm = opts && isNumber(opts.bpm) ? cleanBpm(opts.bpm) : musicBpm, beat = null;
            if (disposed || (bpm === musicBpm && music)) { return; }
            if (music && origin !== null && lastClock !== null) { beat = (lastClock - origin) * RATE / music.beatSamples; }
            musicBpm = bpm;
            music = null;
            if (state.mode === 'music') {
                ensureMusic();
                state.bpm = bpm;
                if (beat !== null) { origin = lastClock - beat * music.beatSamples / RATE; }
                changed();
            }
        };

        // Decodes a sound file (a File, a Blob or an ArrayBuffer) to mono at 44100 Hz.
        // The promise always resolves, with the state. Pick the 'file' mode to use it.
        source.loadFile = function (file) {
            var token = ++fileRequest, ctx;
            function problem(key, vars) {
                if (token === fileRequest && !disposed) { fail('file', key, vars); }
                return state;
            }
            if (disposed) { return Promise.resolve(state); }
            if (!file) { return Promise.resolve(problem('audio.noFile')); }
            if (isNumber(file.size) && file.size > MAX_FILE_BYTES) {
                return Promise.resolve(problem('audio.fileTooBig', { mb: Math.round(MAX_FILE_BYTES / 1048576) }));
            }
            ctx = decoder();
            if (!ctx || typeof ctx.decodeAudioData !== 'function') { return Promise.resolve(problem('audio.noDecode')); }
            return Promise.resolve().then(function () {
                return readBytes(file);
            }).then(function (bytes) {
                return decode(ctx, bytes);
            }).then(function (buffer) {
                var samples;
                if (token !== fileRequest || disposed) { return state; }
                samples = toMono(buffer);
                if (buffer.sampleRate !== RATE) { samples = audio.resampleLinear(samples, buffer.sampleRate, RATE); }
                if (samples.length < FFT_SIZE) { return problem('audio.fileEmpty'); }
                fileSamples = samples;
                blockOf = null;
                state.file = typeof file.name === 'string' ? file.name : null;
                state.seconds = samples.length / RATE;
                settle('file');
                if (state.mode === 'file') {
                    settle('mode');
                    stopNode();
                    origin = null;
                }
                changed();
                return state;
            }).catch(function () {
                return problem('audio.fileUnreadable');
            });
        };

        // 0..1, how loud the page plays the music or the file. It starts at 0: the page stays
        // silent until this is called with more than 0, which browsers want to see happen
        // from a click anyway.
        source.setVolume = function (v) {
            var volume = isNumber(v) ? SM.util.clamp(v, 0, 1) : 0, p;
            state.volume = volume;
            if (disposed) { return; }
            if (volume > 0) {
                p = ensurePlayer();
                if (!p) {
                    fail('sound', 'audio.noSound');
                    return;
                }
                p.master.gain.value = volume;
                wake(p.ctx);
                if (p.broken === null) { settle('sound'); }
            } else {
                stopNode();
                if (player) { player.master.gain.value = 0; }
            }
            changed();
        };

        // 0..1, how loud the suit's microphone hears the music and the files. 1 is full scale.
        source.setLevel = function (v) {
            state.level = isNumber(v) ? SM.util.clamp(v, 0, 1) : DEFAULT_LEVEL;
            changed();
        };

        // The sound settings of the suit for what plays now. Only a file needs its own gain.
        // The microphone is what the one in config.yaml is for, and the test music goes with it.
        source.settingsFor = function (settings) {
            var s = audio.settingsFromConfig(settings);
            if (state.mode === 'file' && fileSamples) { s.min_gain = audio.gainFor(fileSamples, s); }
            return s;
        };

        // Makes the song start again at this clock value, or at the next one that comes by.
        source.rewind = function (clockSeconds) {
            origin = isNumber(clockSeconds) ? clockSeconds : null;
            blockOf = null;
            stopNode();
        };

        // Call every frame. It starts the sound at the right place in the loop when the clock
        // runs, starts it again when the two are more than 60 ms apart (a seek, a hiccup) and
        // stops it when the clock is paused. speed is optional: the speed of the clock, so slow
        // motion sounds slow instead of stuttering.
        source.sync = function (clockSeconds, playing, speed) {
            var samples, p, rate, duration, want, heard, drift, now;
            if (disposed || !isNumber(clockSeconds)) { return; }
            touch(clockSeconds);
            samples = currentSamples();
            if (!playing || !(state.volume > 0) || !samples || (doc && doc.hidden)) {
                stopNode();
                return;
            }
            // The speakers are set up by setVolume. When that did not work it is not tried
            // again here on every frame, the next setVolume tries again.
            p = player;
            if (!p || p.broken === samples) { return; }
            if (p.ctx.state !== 'running') {
                // not allowed to make a sound yet
                stopNode();
                return;
            }
            rate = isNumber(speed) && speed > 0 ? SM.util.clamp(speed, 0.0625, 16) : 1;
            duration = samples.length / RATE;
            want = mod(clockSeconds - origin, duration);
            if (p.node && p.samples === samples && p.rate === rate) {
                now = p.ctx.currentTime;
                // A sound card that is still starting up (that can take a second or two), or one
                // that is stuck, keeps its clock still. Nothing has been heard since the last
                // look then, so there is nothing to put right until it moves again.
                if (now === p.seen) { return; }
                p.seen = now;
                heard = p.anchor + (now - p.startedAt) * rate;
                // the short way round the loop, so the place where it starts again is no jump
                drift = mod(want - heard + duration / 2, duration) - duration / 2;
                if (Math.abs(drift) <= DRIFT_LIMIT) { return; }
            }
            try {
                startNode(p, samples, want, rate);
                p.broken = null;
                if (settle('sound')) { changed(); }
            } catch (e) {
                // this sound will not start here, so it is not tried again on every frame
                p.broken = samples;
                p.node = null;
                p.env = null;
                fail('sound', 'audio.noSound');
            }
        };

        // The 1024 samples the suit's buffer would hold at this clock value: the newest whole
        // block of 1024 that ended at or before it. null stands for silence. The array is
        // used again on the next call, copy it to keep it.
        source.read = function (clockSeconds) {
            var samples, index;
            if (disposed) { return null; }
            if (state.mode === 'mic') { return readMic(); }
            samples = currentSamples();
            if (!samples || !isNumber(clockSeconds)) { return null; }
            touch(clockSeconds);
            index = Math.floor((clockSeconds - origin) * RATE / FFT_SIZE + 1e-9);
            if (blockOf !== samples || blockAt !== index || blockGain !== state.level) {
                audio.loopBlock(samples, (index - 1) * FFT_SIZE, block, state.level);
                blockOf = samples;
                blockAt = index;
                blockGain = state.level;
            }
            return block;
        };

        // Where the song is at this clock value, in beats. It keeps counting up, loop after
        // loop. null when the tempo is not known (the microphone, a file, off).
        source.beatAt = function (clockSeconds) {
            if (disposed || state.mode !== 'music' || !isNumber(clockSeconds)) { return null; }
            touch(clockSeconds);
            return (clockSeconds - origin) * RATE / ensureMusic().beatSamples;
        };

        // a tab in the background draws no frames, so nobody would stop the sound there
        function onHide() { if (doc.hidden) { stopNode(); } }
        // a click, a tap or a key press is the moment a browser lets the sound start
        function onGesture() {
            if (player) { wake(player.ctx); }
            if (mic) { wake(mic.ctx); }
        }
        var GESTURES = ['pointerdown', 'pointerup', 'keydown'];
        var listening = !!(doc && typeof doc.addEventListener === 'function');
        if (listening) {
            doc.addEventListener('visibilitychange', onHide);
            GESTURES.forEach(function (name) { doc.addEventListener(name, onGesture, true); });
        }

        source.dispose = function () {
            if (disposed) { return; }
            disposed = true;
            modeRequest += 1;
            fileRequest += 1;
            stopNode();
            closeMic();
            if (player) {
                try { quiet(player.ctx.close()); } catch (e) { player.ctx = null; }
                player = null;
            }
            if (listening && typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('visibilitychange', onHide);
                GESTURES.forEach(function (name) { doc.removeEventListener(name, onGesture, true); });
            }
            music = null;
            fileSamples = null;
            blockOf = null;
            state.mode = 'off';
            state.bpm = null;
            state.error = null;
            errorAbout = null;
        };

        return source;
    };

    if (typeof module !== 'undefined' && module.exports) { module.exports = SM.audio; }
})(typeof window !== 'undefined' ? window : globalThis);
