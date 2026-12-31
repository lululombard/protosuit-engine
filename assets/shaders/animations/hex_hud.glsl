#version 300 es
precision highp float;

// HEX - Proto HUD
// The round screen as a protogen optic: a hex grid swept by a radar beam (cells light up as it
// passes, a few "data" cells blink), a ticked bezel, a dashed ring and arcs turning in opposite
// directions, and a hexagonal core that breathes with the bass.
// Suit palette by default (electric blue / baby blue / white). Proposal for ProtoMiggy, 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio: row 0 = spectrum (log scale), row 1 = waveform

uniform vec3  primaryColor;    // grid and rings
uniform vec3  secondaryColor;  // lit cells, beam
uniform vec3  accentColor;     // ticks, core highlight
uniform float scanSpeed;       // radar sweep speed (rad/s)
uniform float scanSpeedPhase;        // ∫ scanSpeed dt, summed by the renderer (replaces iTime * scanSpeed: a change of scanSpeed never jumps)
uniform float gridScale;       // hex cells across the screen
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// hex grid: xy = position inside the cell (edges at hexDist 0.5), zw = cell id (centre = id * (1, sqrt 3))
vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}

float bass() {
    float s = 0.0;
    for (int i = 2; i < 26; i += 3) s += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    return s / 8.0;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = length(uv);
    float a = atan(uv.y, uv.x);
    float b = bass() * audioReact;

    vec3 col = vec3(0.02, 0.035, 0.08) * (1.0 - r);

    // ---- hex grid swept by the radar beam
    vec4 hx = hexCoords(uv * gridScale);
    float e = 0.5 - hexDist(hx.xy);                       // 0 on the cell edge
    vec2 cc = hx.zw * vec2(1.0, 1.7320508) / gridScale;   // cell centre
    float sweep = scanSpeedPhase;
    float since = fract((sweep - atan(cc.y, cc.x)) / TAU);
    float lit = exp(-since * 6.0);
    float rnd = hash21(hx.zw);
    float data = step(0.88, rnd) * (0.5 + 0.5 * sin(t * 3.0 + rnd * 30.0));
    float inside = smoothstep(0.37, 0.3, length(cc));
    col += primaryColor * smoothstep(0.05, 0.0, e) * (0.15 + 0.7 * lit) * inside;
    col += secondaryColor * smoothstep(0.08, 0.2, e) * (0.22 * lit + 0.45 * data * (0.3 + lit)) * inside;

    float da = abs(fract((a - sweep) / TAU + 0.5) - 0.5) * TAU;
    col += secondaryColor * exp(-da * 35.0) * smoothstep(0.38, 0.03, r) * 0.35;

    // ---- bezel: thin ring + ticks every 3 degrees, long ticks every 30
    float n = (a / TAU + 0.5) * 120.0;
    float tick = step(0.82, fract(n)) * step(0.449, r) * step(r, 0.466);
    float major = step(0.82, fract(n / 10.0)) * step(0.82, fract(n)) * step(0.432, r) * step(r, 0.466);
    col += accentColor * 0.7 * max(tick, major);
    col += primaryColor * smoothstep(0.003, 0.0, abs(r - 0.472)) * 0.9;

    // ---- dashed ring (turning) and three arcs (turning the other way)
    float dash = step(0.35, fract((a + t * 0.25) / TAU * 24.0)) * smoothstep(0.009, 0.006, abs(r - 0.405));
    col += primaryColor * dash * 0.9;
    float arcs = step(0.35, sin(3.0 * (a - t * 0.4))) * smoothstep(0.003, 0.0, abs(r - 0.385));
    col += secondaryColor * arcs;

    // ---- hexagonal core, breathing with the bass
    float ca = cos(t * 0.3), sa = sin(t * 0.3);
    vec2 q = mat2(ca, -sa, sa, ca) * uv;
    float size = 0.11 * (1.0 + 0.25 * b);
    float hd = abs(hexDist(q / size) - 0.5) * size;
    col += secondaryColor * smoothstep(0.004, 0.0, hd) * (0.8 + b);
    col += secondaryColor * exp(-hd * 60.0) * 0.25 * (0.5 + b);
    float inner = abs(hexDist(q / (size * 0.55)) - 0.5) * size * 0.55;
    col += primaryColor * smoothstep(0.003, 0.0, inner) * 0.8;
    col += mix(secondaryColor, accentColor, 0.5) * exp(-r * r * 260.0) * (0.5 + 1.5 * b);

    // ---- three blips orbiting on the dashed ring
    for (int i = 0; i < 3; i++) {
        float ba = t * 0.6 + float(i) * TAU / 3.0;
        col += accentColor * exp(-length(uv - 0.405 * vec2(cos(ba), sin(ba))) * 220.0) * 0.9;
    }

    col *= smoothstep(0.5, 0.49, r);
    fragColor = vec4(col, 1.0);
}
