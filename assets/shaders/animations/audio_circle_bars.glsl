#version 300 es
precision highp float;
// v2 (2026-11-29): the audio analysis (per-bar levels, bands, waveform trigger) used to be redone by
// EVERY pixel - tens of texture reads each. It is now computed once per frame by a row of pixels in
// the bottom-left corner of the feedback buffer (outside the round screen), and every other pixel
// just reads it back from prevFrame (one frame later). Bars also get a proper fast-attack / slow
// release smoothing and falling peak caps.

// Audio Circle Bars Visualization
// Created by Miggy

// Standard uniforms
uniform float iTime;
uniform int frame;
uniform vec2 iResolution;

// Audio data texture (512x2, R32F)
// Row 0 (y=0.25): FFT frequency magnitudes (0.0-1.0)
// Row 1 (y=0.75): Waveform samples (0.0-1.0, centered at 0.5)
uniform sampler2D iChannel0;
uniform sampler2D uCenterImage;
uniform sampler2D prevFrame;  // This shader's own previous frame (renderer feedback buffer)

// MQTT-controllable uniforms
uniform float speed;          // Animation speed multiplier
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float ringRadius;     // Inner radius where bars start
uniform float barLength;      // FFT bar amplitude gain
uniform float barCount;       // Number of unique bars around the ring
uniform float rainbow;        // 1.0 = rainbow, 0.0 = solid baseColor
uniform vec3 baseColor;       // Solid color when rainbow is off
uniform float freqMaxHz;      // Maximum FFT frequency shown (Hz), e.g. 8000.0 to cut above 8kHz
uniform float minBarLen;      // Base bar length always visible (idle state), e.g. 0.02
uniform float rotSpeed;       // Bar ring rotation speed (degrees/sec)
uniform float speed_rotSpeedPhase;   // ∫ speed * rotSpeed dt, summed by the renderer (replaces iTime * speed * rotSpeed)
uniform float wobbleGain;     // Overall shake/wobble amount (higher = more motion)
uniform float boostFreqHz;    // Shelf boost starts here (Hz) - mic captures highs poorly
uniform float boostGain;      // Extra gain at freqMaxHz, ramping up from 0 at boostFreqHz (0 = off)
uniform float barDamping;     // 0 = bars jump instantly to the new value, closer to 1 = smoother/slower to react
uniform vec3 imageTint;       // Recolors uCenterImage; white (1,1,1) = original image colors untouched

// Input from vertex shader
in vec2 v_fragCoord;

// Output
out vec4 fragColor;

const float PI = 3.14159265359;

const float BAR_START_DEG = -90.0;
const float SYMMETRY_TOGGLE = 1.0;
const float BASS_WOBBLE_GAIN = 0.060;
const float GLOBAL_WOBBLE_HZ = 0.55;
const float BAR_WOBBLE_HZ_MIN = 0.35;
const float BAR_WOBBLE_HZ_MAX = 2.4;
const float FREQ_TO_AMP_INFLUENCE = 1.00;
const float FUND_AMP_GAIN = 2.8;
const float FUND_AMP_THRESHOLD = 0.06;
const float FUND_AMP_SOFT = 0.18;
const float BAR_CURVE_SHIFT_GAIN = 0.48;
const float BAR_CURVE_MAX_SHIFT = 0.08;
const float BAR_CURVE_EXP_MIN = 1.15;
const float BAR_CURVE_EXP_MAX = 2.40;

const float FREQ_BIAS = 0.85;
const float BAR_WIDTH = 0.72;
const float AUDIO_EXP = 0.90;
const float AGC_TARGET = 0.68;
const float AGC_FLOOR = 0.04;
const float AGC_MIN = 0.70;
const float AGC_MAX = 4.00;
const float LIVE_GATE_LOW = 0.010;
const float LIVE_GATE_HIGH = 0.070;
const float BAR_NOISE_GATE = 0.050;
const float BAR_NOISE_SOFT = 0.080;

const float CENTER_RADIUS = 0.20;
const float CENTER_FALLBACK = 0.10;

const vec2 COLOR_ORIGIN_SCREEN = vec2(1.0, 0.0);
const float COLOR_CYCLES = 1.25;
const float COLOR_FLOW_SPEED = 0.45;
const float COLOR_SAT = 0.95;
const float COLOR_VAL = 1.00;

// Recolors a sampled image by its luminance so black/white source art stays
// visible under any tint. Left as original colors when tint is white (default).
vec3 applyImageTint(vec3 rgb, vec3 tint) {
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float isTinted = step(0.02, distance(tint, vec3(1.0)));
    return mix(rgb, luma * tint, isTinted);
}

float fftTap(float u) {
    return texture(iChannel0, vec2(clamp(u, 0.0, 1.0), 0.25)).r;
}

float fftSmooth(float u) {
    float du = 1.0 / 512.0;
    float s = 0.0;
    s += 0.06 * fftTap(u - 2.0 * du);
    s += 0.24 * fftTap(u - 1.0 * du);
    s += 0.40 * fftTap(u);
    s += 0.24 * fftTap(u + 1.0 * du);
    s += 0.06 * fftTap(u + 2.0 * du);
    return s;
}

float barLevel(float u) {
    float du = 1.0 / 512.0;
    float e = fftSmooth(u);
    float energy = log(1.0 + 8.0 * e) / log(9.0);
    float edge = abs(fftSmooth(u + du) - fftSmooth(u - du));
    float detail = clamp(edge * 3.0, 0.0, 1.0);
    return mix(energy, detail, 0.35);
}

float rawEnergyLevel() {
    float e = 0.0;
    e += fftTap(0.010);
    e += fftTap(0.018);
    e += fftTap(0.028);
    e += fftTap(0.045);
    e += fftTap(0.070);
    e += fftTap(0.110);
    e += fftTap(0.160);
    e += fftTap(0.230);
    e += fftTap(0.300);
    e += fftTap(0.420);
    e += fftTap(0.560);
    e += fftTap(0.740);
    return e / 12.0;
}

float bassLevel() {
    float b = 0.0;
    b += fftTap(0.010);
    b += fftTap(0.020);
    b += fftTap(0.035);
    b += fftTap(0.055);
    b += fftTap(0.080);
    b *= 0.2;

    b = pow(clamp(b * 2.2, 0.0, 1.0), 0.85);
    return b;
}


vec3 hsv2rgb(vec3 c) {
    vec3 rgb = clamp(abs(mod(c.x * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
    rgb = rgb * rgb * (3.0 - 2.0 * rgb);
    return c.z * mix(vec3(1.0), rgb, c.y);
}

void mainImage(out vec4 fragColor_out, in vec2 fragCoord) {
    float t = speedPhase;

    float globalWobblePhase = t * (2.0 * PI * GLOBAL_WOBBLE_HZ);

    float minRes = min(iResolution.x, iResolution.y);
    vec2 uvBase = (fragCoord - 0.5 * iResolution.xy) / minRes;

    vec2 globalShake = wobbleGain * vec2(
        sin(globalWobblePhase),
        cos(globalWobblePhase * 1.17 + 1.1)
    );

    vec2 uv = uvBase + globalShake;
    vec2 st = (uv * minRes + 0.5 * iResolution.xy) / iResolution.xy;
    float r = length(uv);
    float bass = texelFetch(prevFrame, ivec2(63, 0), 0).r;   // smoothed bass, analysed once per frame
    float barRot = radians(speed_rotSpeedPhase);
    float angle = atan(uv.y, uv.x) + barRot;
    float angle01 = fract(angle / (2.0 * PI) + 1.0);

    float start01 = fract(BAR_START_DEG / 360.0 + 1.0);
    float rel = fract(angle01 - start01 + 1.0);
    float relMirror = (rel <= 0.5) ? (rel * 2.0) : ((1.0 - rel) * 2.0);
    float pos01 = mix(rel, relMirror, clamp(SYMMETRY_TOGGLE, 0.0, 1.0));

    float barPhaseData = pos01 * barCount;
    float barIdx = floor(barPhaseData);

    // Map bar index to FFT texture UV, capped at freqMaxHz
    // Audio texture is log-spaced 20Hz..TEXTURE_MAX_HZ (audio_capture.py's
    // max_freq_hz, currently 6000 - mic hardware doesn't capture meaningfully
    // above that, so the pipeline no longer maps the full 20..22050 range).
    // Must match config.yaml audio_capture.max_freq_hz if that ever changes.
    vec4  barMem = texelFetch(prevFrame, ivec2(int(barIdx), 0), 0);
    float amp  = barMem.r;      // smoothed level of this bar
    float peak = barMem.g;      // falling peak
    float barLen = minBarLen + barLength * amp;
    float outerRadius = ringRadius + max(0.0, barLen);

    float barPhaseMask = barPhaseData;
    float inBar = abs(fract(barPhaseMask) - 0.5);
    float aaBar = fwidth(barPhaseMask) + 0.002;
    float barMaskAng = 1.0 - smoothstep(0.5 * BAR_WIDTH, 0.5 * BAR_WIDTH + aaBar, inBar);

    float aaRad = 2.0 / min(iResolution.x, iResolution.y);
    float barMaskRad = smoothstep(ringRadius - aaRad, ringRadius + aaRad, r);
    barMaskRad *= 1.0 - smoothstep(outerRadius - aaRad, outerRadius + aaRad, r);
    float barLenGate = clamp(barLen / (barLen + 0.75 * aaRad), 0.0, 1.0);

    float bars = barMaskAng * barMaskRad * barLenGate;
    // brighter towards the tip, falling peak cap, soft glow
    float along = clamp((r - ringRadius) / max(barLen, 1e-3), 0.0, 1.0);
    float capR  = ringRadius + minBarLen + barLength * peak + 0.008;
    float cap   = barMaskAng * (1.0 - smoothstep(0.003, 0.003 + aaRad, abs(r - capR))) * step(0.02, peak);
    float glow  = smoothstep(0.5 * BAR_WIDTH + 0.25, 0.5 * BAR_WIDTH, inBar) * step(ringRadius, r)
                * exp(-max(r - outerRadius, 0.0) * 35.0) * (1.0 - barMaskRad) * amp * 0.35;

    float dist01 = distance(st, COLOR_ORIGIN_SCREEN) / 1.41421356;
    float hue = fract(dist01 * COLOR_CYCLES - t * COLOR_FLOW_SPEED);
    vec3 rainbowColor = hsv2rgb(vec3(hue, COLOR_SAT, COLOR_VAL));
    vec3 barsColor = mix(baseColor, rainbowColor, clamp(rainbow, 0.0, 1.0));

    vec3 color = bars * barsColor * (0.6 + 0.6 * along);
    color += mix(barsColor, vec3(1.0), 0.6) * cap;
    color += barsColor * glow;
    // bass ring around the centre image
    float ringD = abs(r - (CENTER_RADIUS + 0.014 + 0.012 * bass));
    color += barsColor * (exp(-ringD * 260.0) * (0.35 + 1.4 * bass) + exp(-ringD * 40.0) * 0.12 * bass);

    float centerMask = 1.0 - smoothstep(CENTER_RADIUS - aaRad, CENTER_RADIUS + aaRad, r);
    // color = mix(color, vec3(CENTER_FALLBACK), centerMask);
    vec2 imgUV = uv / (CENTER_RADIUS * 2.0) + 0.5;
    vec4 imgSample = texture(uCenterImage, imgUV);
    color = mix(color, applyImageTint(imgSample.rgb, imageTint), centerMask * imgSample.a);

    // Alpha channel carries this pixel's damped amp for next frame's
    // prevFrame readback (final display output ignores alpha, RGB only).
    fragColor_out = vec4(color, 1.0);
}

// per-bar target level: the original per-pixel pipeline, now run once per bar
float barTarget(float barIdx, float bc, float agc, float liveGate) {
    const float TEXTURE_MAX_HZ = 6000.0;
    float freqMaxU = log(clamp(freqMaxHz, 21.0, TEXTURE_MAX_HZ) / 20.0) / log(TEXTURE_MAX_HZ / 20.0);
    float u = pow(clamp((barIdx + 0.5) / bc, 0.0, 1.0), FREQ_BIAS) * freqMaxU;
    float d = freqMaxU / bc;
    float amp = 0.25 * barLevel(u - d) + 0.5 * barLevel(u) + 0.25 * barLevel(u + d);
    float uBoostStart = log(clamp(boostFreqHz, 21.0, TEXTURE_MAX_HZ) / 20.0) / log(TEXTURE_MAX_HZ / 20.0);
    float shelfT = clamp((u - uBoostStart) / max(freqMaxU - uBoostStart, 0.0001), 0.0, 1.0);
    amp *= 1.0 + boostGain * shelfT;
    amp = pow(max(amp * agc, 0.0), AUDIO_EXP);
    float barGate = smoothstep(BAR_NOISE_GATE, BAR_NOISE_GATE + BAR_NOISE_SOFT, amp);
    return amp * barGate * liveGate;
}

void main() {
    ivec2 px = ivec2(v_fragCoord);
    if (px.y == 0 && px.x < 64) {                      // analysis row (invisible corner)
        vec4 prev = texelFetch(prevFrame, px, 0);
        float bc = clamp(floor(barCount), 1.0, 60.0);
        if (px.x < int(bc)) {
            float rawLevel = rawEnergyLevel();
            float agc = clamp(AGC_TARGET / (AGC_FLOOR + rawLevel), AGC_MIN, AGC_MAX);
            float liveGate = smoothstep(LIVE_GATE_LOW, LIVE_GATE_HIGH, rawLevel);
            float target = barTarget(float(px.x), bc, agc, liveGate);
            float release = mix(0.35, 0.04, clamp(barDamping, 0.0, 0.95));   // barDamping now = slower fall
            float a = target > prev.r ? mix(prev.r, target, 0.75) : mix(prev.r, target, release);
            fragColor = vec4(a, max(a, prev.g - 0.01), 0.0, 1.0);
        } else if (px.x == 63) {
            fragColor = vec4(mix(prev.r, bassLevel(), 0.5), 0.0, 0.0, 1.0);
        } else {
            fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        }
        return;
    }
    mainImage(fragColor, v_fragCoord);
}
