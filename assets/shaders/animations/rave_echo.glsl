#version 300 es
precision highp float;

// RAVE - Kick Echo
// Feedback shader: every frame the previous image is zoomed out a little, turned and hue-shifted,
// and new light is injected in the centre: a hexagon that flashes on each kick and the live
// waveform as a ring. Each kick leaves an expanding hexagonal shockwave, the highs throw sparks.
// Kicks are detected as sudden rises of the bass above its running average, which the shader keeps
// in the alpha of two corner pixels (never visible on the round screen) of its own feedback buffer.
// Without music, a slow heartbeat keeps it alive. Proposal for ProtoMiggy (rave theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio: row 0 = spectrum (log scale), row 1 = waveform
uniform sampler2D prevFrame;   // this shader's previous frame (renderer feedback buffer)

uniform vec3  baseColor;       // colour of the injected light (cycles if colorSpeed > 0)
uniform float colorSpeed;      // 0 = fixed colour
uniform float colorSpeedPhase;       // ∫ colorSpeed dt, summed by the renderer (replaces iTime * colorSpeed: a change of colorSpeed never jumps)
uniform float zoom;            // expansion per frame (1.01..1.06)
uniform float decay;           // how long the echoes last (0.9..0.99)
uniform float hueShift;        // hue rotation per frame (radians)
uniform float spin;            // rotation per frame (radians)
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}
vec3 hueRotate(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}
vec3 hue(float h) {
    return clamp(abs(fract(h + vec3(0.0, 2.0, 1.0) / 3.0) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
}
float band(int a, int b, int step_) {
    float s = 0.0, n = 0.0;
    for (int i = a; i < b; i += step_) { s += texelFetch(iChannel0, ivec2(i, 0), 0).x; n += 1.0; }
    return s / n;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;

    // previous frame, zoomed out and turned: everything flows outward
    float ca = cos(spin), sa = sin(spin);
    vec2 q = mat2(ca, -sa, sa, ca) * uv / zoom;
    vec3 prev = texture(prevFrame, q * res.y / res + 0.5).rgb;
    prev = hueRotate(prev, hueShift);
    prev = max(prev * decay - 0.6 / 255.0, 0.0);             // the -0.6/255 lets 8-bit echoes reach black

    float bass = band(1, 25, 3) * audioReact;
    float high = band(250, 450, 25) * audioReact;

    vec3 c = mix(baseColor, hue(colorSpeedPhase * 0.1), step(0.001, colorSpeed));

    // kick hexagon in the centre (plus a faint idle pulse so the screen never goes fully dark)
    float rs = sin(t * 0.5) * 0.5;
    vec2 hq = mat2(cos(rs), -sin(rs), sin(rs), cos(rs)) * uv;
    float size = 0.05 + 0.045 * bass;
    float hd = abs(hexDist(hq / size) - 0.5) * size;
    // kick detection: bass above its running average (memory: alpha of pixels (0,0) and (1,0))
    float bassAvg = texelFetch(prevFrame, ivec2(0, 0), 0).a;
    float kickAvg = texelFetch(prevFrame, ivec2(1, 0), 0).a;
    float kick = clamp((bass - bassAvg - 0.04) * 5.0, 0.0, 1.0);
    float idle = 1.0 - smoothstep(0.01, 0.06, kickAvg);          // no kicks lately: slow heartbeat
    float beat = pow(1.0 - fract(t * 1.0), 12.0);
    float shape = exp(-hd * 110.0);                              // thick enough to survive the resampling blur
    float inj = shape * (kick * 1.8 + idle * 0.8 * beat);        // nothing constant: it would pile up into a haze

    // waveform ring
    float a = atan(uv.y, uv.x);
    float w = texelFetch(iChannel0, ivec2(int((a / 6.2831853 + 0.5) * 511.0), 1), 0).x - 0.5;
    inj += exp(-abs(length(uv) - (0.035 + w * 0.05 * audioReact)) * 300.0) * 0.9 * kick;   // only on kicks: anything steady piles up

    // sparks on the highs
    vec2 cell = floor(uv * 45.0);
    float spark = step(0.996 - high * 0.012, hash21(cell + floor(t * 30.0))) * high * 3.0;

    vec3 col = prev + c * inj + vec3(1.0) * spark;
    float mem = 1.0;
    ivec2 px = ivec2(v_fragCoord);
    if (px == ivec2(0, 0)) mem = mix(bassAvg, bass, 0.06);
    if (px == ivec2(1, 0)) mem = mix(kickAvg, kick, 0.03);
    fragColor = vec4(min(col, 1.0), mem);
}
