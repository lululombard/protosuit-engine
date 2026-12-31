#!/usr/bin/env python3
"""Rhythm analysis of a music video's soundtrack (2026-12-01): tempo, beats, downbeats, strong passages.

Decodes the audio with ffmpeg (mono 22050 Hz), then:
  - onset envelope = positive spectral flux of the log spectrum (STFT 2048 / hop 512, ~23 ms)
  - tempo = autocorrelation peak of the onset envelope between 70 and 190 BPM (with a mild preference for
    90-150 BPM, where pop songs usually sit), refined to a fraction of a frame
  - beat grid = the phase that collects the most onset energy over the whole song (constant tempo), each beat
    then snapped to the strongest onset within +-60 ms
  - downbeats = the one of the 4 beat positions in the bar with the most bass (kick) energy
  - strong passages ("kiai") = bars whose loudness is in the top third, merged into sections
Writes <name>.rythme.json next to the audio and prints a summary.

Usage (on the Pi, engine python has numpy):  python3 analyse_rythme.py video_or_audio_file [...]
"""
import json
import os
import subprocess
import sys

import numpy as np

SR, NFFT, HOP = 22050, 2048, 512


def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vn", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def analyse(path):
    x = load(path)
    dur = len(x) / SR
    win = np.hanning(NFFT).astype(np.float32)
    n = 1 + (len(x) - NFFT) // HOP
    frames = np.lib.stride_tricks.as_strided(x, (n, NFFT), (x.strides[0] * HOP, x.strides[0]))
    mag = np.abs(np.fft.rfft(frames * win, axis=1))
    freqs = np.fft.rfftfreq(NFFT, 1 / SR)
    logm = np.log1p(100 * mag)
    flux = np.maximum(logm[1:] - logm[:-1], 0).sum(axis=1)
    flux = np.concatenate([[0], flux])
    # local normalisation (subtract a moving average)
    k = int(0.5 * SR / HOP)
    onset = np.maximum(flux - np.convolve(flux, np.ones(k) / k, mode="same"), 0)
    fps = SR / HOP
    bass = mag[:, freqs < 150].sum(axis=1)
    rms = np.sqrt((frames ** 2).mean(axis=1))

    # tempo by autocorrelation
    o = onset - onset.mean()
    ac = np.correlate(o, o, mode="full")[len(o) - 1:]
    lags = np.arange(len(ac))
    bpm_of = lambda lag: 60 * fps / lag
    lo, hi = int(60 * fps / 190), int(60 * fps / 70)
    cand = lags[lo:hi]
    weight = np.exp(-0.5 * (np.log2(bpm_of(cand) / 120) / 0.9) ** 2)   # mild prior around 120 BPM
    score = ac[lo:hi] * weight
    lag = cand[np.argmax(score)]
    # parabolic refinement
    a, b, c = ac[lag - 1], ac[lag], ac[lag + 1]
    lagf = lag + 0.5 * (a - c) / (a - 2 * b + c) if (a - 2 * b + c) != 0 else lag
    period = lagf
    bpm = bpm_of(period)

    # phase: comb over the whole song
    best, phase = -1, 0.0
    for ph in np.linspace(0, period, 64, endpoint=False):
        idx = np.round(np.arange(ph, len(onset), period)).astype(int)
        idx = idx[idx < len(onset)]
        sc = onset[idx].sum()
        if sc > best:
            best, phase = sc, ph
    grid = np.arange(phase, len(onset), period)
    # snap each beat to the strongest onset within +-60 ms
    w = int(0.06 * fps)
    beats = []
    for g in grid:
        i0, i1 = max(int(g) - w, 0), min(int(g) + w + 1, len(onset))
        j = i0 + int(np.argmax(onset[i0:i1])) if onset[i0:i1].max() > 0.5 * onset.mean() else int(round(g))
        beats.append(j)
    beats = np.array(beats)
    # downbeat: which of the 4 positions has the most bass
    bscore = [bass[beats[p::4]].sum() for p in range(4)]
    dpos = int(np.argmax(bscore))
    downbeats = beats[dpos::4]
    # strong passages: bars in the top third of loudness
    bars = [(downbeats[i], downbeats[i + 1]) for i in range(len(downbeats) - 1)]
    loud = np.array([rms[a:b].mean() for a, b in bars])
    thr = np.quantile(loud, 2 / 3) if len(loud) else 0
    sections, cur = [], None
    for (a, b), l in zip(bars, loud):
        if l >= thr:
            cur = [a, b] if cur is None else [cur[0], b]
        elif cur is not None:
            if (cur[1] - cur[0]) / fps > 4:
                sections.append(cur)
            cur = None
    if cur is not None and (cur[1] - cur[0]) / fps > 4:
        sections.append(cur)

    ms = lambda f: int(round(f / fps * 1000))
    out = {
        "file": os.path.basename(path), "duration_s": round(dur, 2), "bpm": round(bpm, 2),
        "beat_ms": round(60000 / bpm, 2), "first_beat_ms": ms(beats[0]), "first_downbeat_ms": ms(downbeats[0]),
        "beats_ms": [ms(b) for b in beats], "downbeats_ms": [ms(b) for b in downbeats],
        "strong_sections_ms": [[ms(a), ms(b)] for a, b in sections],
        "tempo_confidence": round(float(score.max() / (np.sort(score)[-len(score) // 10:].mean() + 1e-9)), 2),
    }
    dest = os.path.splitext(path)[0] + ".rythme.json"
    json.dump(out, open(dest, "w"), indent=1)
    fmt = lambda t: f"{int(t // 60000)}:{(t % 60000) / 1000:05.2f}"
    print(f"== {out['file']}  ({fmt(out['duration_s'] * 1000)})")
    print(f"   tempo {out['bpm']} BPM (1 beat = {out['beat_ms']} ms), first beat {fmt(out['first_beat_ms'])},"
          f" first downbeat {fmt(out['first_downbeat_ms'])}, {len(beats)} beats, confidence {out['tempo_confidence']}")
    print("   strong passages: " + ", ".join(f"{fmt(a)}-{fmt(b)}" for a, b in out["strong_sections_ms"]))
    print(f"   -> {dest}")


if __name__ == "__main__":
    for p in sys.argv[1:]:
        analyse(p)
