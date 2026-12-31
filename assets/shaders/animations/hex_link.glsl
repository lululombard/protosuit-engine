#version 300 es
precision highp float;

// HEX - Link
// Uses the two screens as ONE scene: a hexagonal node at the centre of each screen, linked by a data
// bus. Pulses leave one node, cross the screen, disappear in the gap between the two screens and
// arrive on the other one, which flashes and answers. Each display gets its own 'side' uniform
// (-1 left, +1 right), so the shader is computed once per screen (no mirror copy here).
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;

uniform float side;            // -1 = left display, +1 = right display (per-display uniform)
uniform vec3  lineColor;       // bus and grid
uniform vec3  pulseColor;      // data pulses
uniform vec3  nodeColor;       // the two nodes
uniform float pulseSpeed;      // crossings per second (roughly)
uniform float pulseSpeedPhase;       // ∫ pulseSpeed dt, summed by the renderer (replaces iTime * pulseSpeed: a change of pulseSpeed never jumps)
uniform float gap;             // space between the two screens, in screen widths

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
vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;

    float D = 0.5 + gap * 0.5;                    // half distance between the two screen centres
    vec2 w = vec2(uv.x + side * D, uv.y);         // shared world: nodes at (-D, 0) and (+D, 0)

    // background grid, continuous from one screen to the other
    vec4 hx = hexCoords(w * 11.0);
    float e = 0.5 - hexDist(hx.xy);
    vec3 col = vec3(0.01, 0.02, 0.05);
    col += lineColor * smoothstep(0.04, 0.0, e) * 0.12 * (0.6 + 0.4 * hash21(hx.zw));

    // the bus between the nodes
    float onBus = step(abs(w.x), D);
    col += lineColor * (smoothstep(0.004, 0.0, abs(abs(w.y) - 0.018)) * 0.5 + exp(-abs(w.y) * 60.0) * 0.06) * onBus;

    // pulses: four of them, alternating directions; flashes at departure and arrival
    float arriveL = 0.0, arriveR = 0.0;
    for (int k = 0; k < 4; k++) {
        float fk = float(k);
        float dir = mod(fk, 2.0) < 0.5 ? 1.0 : -1.0;
        float f = fract(pulseSpeedPhase * (0.8 + 0.15 * fk) + hash21(vec2(fk, 3.0)));
        float px = dir * mix(-D, D, f);
        float dx = (w.x - px) * dir;                         // < 0 behind the head
        float head = exp(-length(vec2(w.x - px, w.y)) * 70.0);
        float tail = (dx < 0.0 ? exp(dx * 9.0) : 0.0) * exp(-abs(w.y) * 140.0) * onBus;
        col += pulseColor * (head * 1.6 + tail * 0.8);
        float arrive = exp(-f * 10.0);                       // just wrapped: arrived, and the next one leaves
        if (dir > 0.0) arriveR += arrive; else arriveL += arrive;
    }

    // the node of this screen (and the other one, offscreen)
    for (int n = 0; n < 2; n++) {
        float nx = n == 0 ? -D : D;
        float flash = n == 0 ? arriveL : arriveR;
        vec2 np = w - vec2(nx, 0.0);
        float nr = length(np);
        float h1 = abs(hexDist(rot(t * 0.4) * np) - 0.1);
        float h2 = abs(hexDist(rot(-t * 0.25) * np) - 0.16);
        col += nodeColor * (smoothstep(0.004, 0.0, h1) * (0.8 + flash) + smoothstep(0.003, 0.0, h2) * 0.4);
        col += nodeColor * exp(-nr * nr * 220.0) * (0.4 + 1.5 * flash);
        col += pulseColor * exp(-abs(nr - (1.0 - min(flash, 1.0)) * 0.3) * 60.0) * min(flash, 1.0) * 0.5;   // arrival shockwave
    }

    col *= smoothstep(0.5, 0.48, length(uv));
    fragColor = vec4(col, 1.0);
}
