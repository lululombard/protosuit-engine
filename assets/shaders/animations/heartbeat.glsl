#version 300 es
precision highp float;

// Heartbeat (v2, 2026-11-29) — a bubblegum-pink heart outlined in white, thumping once per beat at
// a set BPM, each beat launching a heart-shaped colour wipe that sweeps the background to the other
// colour (the original's signature, kept). v2 adds: a glossy, shaded heart with a drop shadow and a
// glow on the beat, a burst of little hearts flying out on every beat, and a faint pattern of tiny
// hearts drifting in the background. Same uniforms.

uniform float iTime;
uniform vec2 iResolution;

uniform float bpm;             // Beats per minute driving the heartbeat pulse
uniform float bpmPhase;              // ∫ bpm dt, summed by the renderer (replaces iTime * bpm: a change of bpm never jumps)
uniform vec3  heartColor;      // Colour of the heart
uniform vec3  borderColor;     // Outline colour hugging the heart's silhouette
uniform float borderThickness; // Outline thickness, as a fraction of the heart's own shape
uniform vec3  bgColorA;        // First background colour
uniform vec3  bgColorB;        // Second background colour, alternates with A every beat
uniform float size;            // Overall size of the heart
uniform float pulseStrength;   // How much the heart scales on each beat
uniform float sweepSpread;     // How far the heart-shaped wipe grows before covering the whole frame

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;

// Closed-form 2D distance to a heart (tip at y = 0, lobes up to y ~ 1.1)
float sdHeart(vec2 p) {
    p.x = abs(p.x);
    if (p.y + p.x > 1.0)
        return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    float d1 = dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0));
    float d2 = dot(p - 0.5 * max(p.x + p.y, 0.0), p - 0.5 * max(p.x + p.y, 0.0));
    return sqrt(min(d1, d2)) * sign(p.x - p.y);
}
// heart of size s centred at c, in screen units
float heartAt(vec2 uv, vec2 c, float s) {
    return sdHeart((uv - c) / s + vec2(0.0, 0.55)) * s;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float aa = 1.5 / min(res.x, res.y);

    float period = 60.0 / max(bpm, 1.0);
    float cyclePos = fract(bpmPhase / 60.0) * period;
    float beat = exp(-cyclePos * 16.0);
    float beatIndex = floor(bpmPhase / 60.0);
    float sweepPhase = cyclePos / period;                 // 0 at the beat -> 1 just before the next

    float scale = size * (1.0 + pulseStrength * beat);

    // ---- background: the heart-shaped wipe (original), alternating the two colours every beat
    vec3 sweepColor = mix(bgColorA, bgColorB, mod(beatIndex, 2.0));
    vec3 aheadColor = mix(bgColorA, bgColorB, mod(beatIndex - 1.0, 2.0));
    float sweepScale = scale * (1.0 + sweepPhase * sweepSpread);
    float dSweep = heartAt(uv, vec2(0.0), sweepScale);
    float swept = smoothstep(aa, -aa, dSweep);
    vec3 col = mix(aheadColor, sweepColor, swept);
    // the wipe front gets a thin bright edge
    col = mix(col, vec3(1.0), (1.0 - smoothstep(0.0, 0.006, abs(dSweep))) * 0.35 * (1.0 - sweepPhase));

    // faint pattern of tiny hearts drifting in the background
    vec2 q = rot(0.25) * uv * 7.0 + vec2(iTime * 0.15, iTime * 0.1);
    vec2 cell = floor(q);
    vec2 lq = fract(q) - 0.5;
    lq.x += 0.5 * mod(cell.y, 2.0) - 0.25;
    float tiny = smoothstep(0.01, -0.01, heartAt(lq, vec2(0.0), 0.22));
    col *= 1.0 - 0.07 * tiny;

    // ---- burst of little hearts flying out on every beat
    // (they sit on a circle: only the one nearest to this pixel's angle needs evaluating)
    {
        float off = beatIndex * 0.45;
        float k = floor((atan(uv.y, uv.x) - off) / (TAU / 8.0) + 0.5);
        float a = k * TAU / 8.0 + off;
        float dist = scale * 0.9 + pow(sweepPhase, 0.6) * 0.32;
        vec2 c = vec2(cos(a), sin(a)) * dist;
        float s = 0.038 * (1.0 - sweepPhase) + 0.004;
        float d = heartAt(uv, c, s);
        col = mix(col, mix(heartColor, vec3(1.0), 0.35), smoothstep(aa, -aa, d) * (1.0 - sweepPhase));
    }

    // ---- the heart
    vec2 p = uv / max(scale, 0.001);
    p.y += 0.55;
    float dLocal = sdHeart(p);
    float d = dLocal * scale;

    // drop shadow
    float dShadow = heartAt(uv - vec2(0.012, -0.02), vec2(0.0), scale);
    col *= 1.0 - 0.28 * smoothstep(0.04, -0.01, dShadow - scale * borderThickness * 0.5);

    // glow on the beat
    col += heartColor * exp(-max(d, 0.0) * 22.0) * beat * 0.45;

    // white outline (original), anti-aliased in local units so it scales with the heart
    float aaLocal = aa / max(scale, 0.001);
    float borderHalf = borderThickness * 0.5;
    float border = 1.0 - smoothstep(borderHalf - aaLocal, borderHalf + aaLocal, abs(dLocal));
    col = mix(col, borderColor, border);

    // filled heart: lit from the top left, darker rim, glossy highlight on the left lobe
    float mask = smoothstep(aa, -aa, d);
    float shade = 1.12 - 0.3 * clamp((1.05 - p.y) * 0.9 + p.x * 0.25, 0.0, 1.0);
    vec3 fill = heartColor * shade;
    fill *= 0.82 + 0.18 * smoothstep(0.0, -0.18, dLocal);
    vec2 hp = (p - vec2(-0.27, 0.82)) * vec2(1.0, 1.7);
    fill = mix(fill, vec3(1.0), smoothstep(0.13, 0.04, length(hp)) * 0.55);
    fill += heartColor * beat * 0.15;
    col = mix(col, fill, mask);

    fragColor = vec4(col, 1.0);
}
