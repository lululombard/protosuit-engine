#version 300 es
precision highp float;

// HEX BOOT - the visor's start-up sequence, played each time the shader is selected, then the idle screen.
//   0.0 s  a cursor blinks in the middle
//   0.7 s  the hexagon outline draws itself, edge after edge
//   1.7 s  the hex grid lights up around it like a ripple
//   2.8 s  a segmented progress ring fills around the hexagon (with a hesitation, as real loading bars do)
//   4.6 s  a short glitch
//   5.0 s  the hexagon fills with a bounce, the ring locks, a pulse runs over the grid
//   then   idle: the white hexagon turns slowly, the ring turns the other way, a heartbeat pulse
//          crosses the grid now and then
// Boop: quick reboot (glitch, the ring fills again, the hexagon bounces back in).
// Flat colours only (white / baby blue / dark electric blue), no bevel, no shadow.
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;

uniform vec3  hexColor;      // the hexagon (white)
uniform vec3  accentColor;   // lines, ring (baby blue)
uniform vec3  dimColor;      // grid (dark electric blue)
uniform float size;          // hexagon radius
uniform float rotSpeed;      // idle rotation, turns per second
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float pulseEvery;    // seconds between idle pulses

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float TAU = 6.2831853;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
// pointy-top hexagon SDF, r = circumradius
float sdHex(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p.yx);
    float ri = r * 0.866025404;
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * ri, k.z * ri), ri);
    return length(p) * sign(p.y);
}
vec4 hexCell(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
// overshooting ease (bounce in)
float backOut(float x) { x = clamp(x, 0.0, 1.0); float c = 2.2; return 1.0 + (c + 1.0) * pow(x - 1.0, 3.0) + c * pow(x - 1.0, 2.0); }

void main() {
    vec2 p0 = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float aa = 1.3 / iResolution.y;

    // sequence time: from the shader start, or a short reboot after a boop
    float T = iTime;
    bool reboot = iBoopTime >= 0.0 && iBoopTime < 4.0 && iBoopTime < iTime;
    if (reboot) T = 4.4 + iBoopTime;                      // jump to the glitch, then fill and lock again

    // glitch: horizontal slices shift, colours split
    float glitch = smoothstep(4.5, 4.6, T) * (1.0 - smoothstep(4.9, 5.0, T));
    vec2 p = p0;
    if (glitch > 0.0) {
        float band = floor(p.y * 26.0);
        float h = hash21(vec2(band, floor(T * 30.0)));
        p.x += (h - 0.5) * 0.12 * step(0.55, h) * glitch;
    }

    float idle = smoothstep(5.0, 6.0, T);
    float spin = (rotSpeedPhase - 5.0 * rotSpeed) * TAU * idle;
    vec2 ph = rot(-spin) * p;
    float R = size;

    vec3 col = vec3(0.0);

    // ---- hex grid, lit by a ripple from the centre, then faint; idle pulses run over it
    vec4 hc = hexCell(p / 0.06);
    float cellR = length(hc.zw * vec2(1.0, 1.7320508)) * 0.06;
    float edge = abs(sdHex(hc.xy, 0.5 / 0.866025404 * 0.98)) * 0.06;    // distance to the cell outline
    float gridLine = smoothstep(aa * 1.2, 0.0, edge - 0.0006);
    float ripple = T - 1.7 - cellR * 2.2;                                // when this cell lights
    float lit = smoothstep(0.0, 0.08, ripple) * (0.35 + 0.65 * exp(-max(ripple, 0.0) * 3.0));
    float pulse = 0.0;
    if (T > 5.0) {
        pulse += exp(-pow((T - 5.0) * 0.9 - cellR, 2.0) * 300.0);                 // lock pulse
        float pe = max(pulseEvery, 1.0);
        float tp = mod(T - 6.0, pe);
        pulse += exp(-pow(tp * 0.8 - cellR, 2.0) * 300.0) * step(6.0, T);      // heartbeat
        pulse += 0.6 * exp(-pow((tp - 0.25) * 0.8 - cellR, 2.0) * 300.0) * step(6.0, T);
    }
    float outside = smoothstep(R * 1.05, R * 1.25, length(p));
    col += dimColor * gridLine * lit * outside * 1.3;
    col += accentColor * gridLine * pulse * outside * 0.9;

    // ---- cursor
    float cursorOn = step(T, 0.75) * step(0.5, fract(T * 2.5));
    col = mix(col, accentColor, cursorOn * smoothstep(aa, -aa, abs(p.x) - 0.006) * smoothstep(aa, -aa, abs(p.y) - 0.022));

    // ---- hexagon outline drawn edge by edge (0.7 .. 1.7 s)
    float dHex = sdHex(ph, R);
    float aAng = atan(ph.x, ph.y);                           // from the top vertex, clockwise
    float a01 = fract(aAng / TAU);
    float drawn = ease((T - 0.7) / 1.0);
    float outline = smoothstep(aa, -aa, abs(dHex) - 0.004) * step(a01, drawn) * step(0.7, T);
    col = mix(col, accentColor, outline);

    // ---- progress ring (2.8 .. 4.6 s), 48 segments, hesitates at ~60 %
    float rr = length(p);
    float ringR = R * 1.32;
    float ringA = fract(atan(p.x, p.y) / TAU + (T > 5.0 ? -(rotSpeedPhase - 5.0 * rotSpeed) * 0.5 : 0.0));
    float prog = T < 2.8 ? 0.0 : (T < 3.6 ? ease((T - 2.8) / 0.8) * 0.6 : (T < 4.1 ? 0.6 + 0.04 * ease((T - 3.6) / 0.5) : 0.64 + 0.36 * ease((T - 4.1) / 0.45)));
    if (reboot) prog = iBoopTime < 0.6 ? 0.0 : ease((iBoopTime - 0.6) / 0.6);
    float seg = fract(ringA * 48.0);
    float segOn = step(0.18, seg) * step(seg, 0.82);
    float band = smoothstep(aa, -aa, abs(rr - ringR) - 0.012);
    float filled = step(ringA, prog);
    float track = band * segOn;
    col = mix(col, dimColor, track * step(2.6, T) * 0.9);
    col = mix(col, accentColor, track * filled);
    // flicker on the segment being loaded
    float head = step(abs(ringA - prog), 1.0 / 48.0) * step(fract(T * 12.0), 0.5) * step(prog, 0.99) * step(2.8, T);
    col = mix(col, hexColor, track * head);
    // the ring locks: thin full circle when done
    float locked = smoothstep(4.55, 4.7, T);
    col = mix(col, accentColor, smoothstep(aa, -aa, abs(rr - ringR - 0.022) - 0.0015) * locked);

    // ---- the hexagon fills with a bounce (5.0 s)
    float fillT = backOut((T - 5.0) / 0.55);
    if (T > 5.0) {
        float d = sdHex(ph, R * fillT);
        col = mix(col, hexColor, smoothstep(aa, -aa, d));
    }

    // glitch colour split
    if (glitch > 0.0) {
        float g = hash21(vec2(floor(p0.y * 40.0), floor(T * 24.0)));
        col = mix(col, col.brg, step(0.8, g) * glitch);
        col += accentColor * step(0.93, g) * 0.5 * glitch;
    }
    fragColor = vec4(col, 1.0);
}
