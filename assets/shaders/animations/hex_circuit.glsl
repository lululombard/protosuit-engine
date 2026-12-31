#version 300 es
precision highp float;

// HEX - Hex Circuit
// A protogen circuit board routed on a hexagonal grid: copper traces follow some of the hex edges,
// pads sit on the corners, and data pulses run along the traces (each trace its own direction and
// rhythm), lighting the vias as they pass. The board drifts slowly.
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;

uniform vec3  boardColor;    // solder mask (dark armature blue)
uniform vec3  traceColor;    // copper traces
uniform vec3  pulseColor;    // data pulses
uniform float pulseSpeed;    // pulses per second (average)
uniform float pulseSpeedPhase;       // ∫ pulseSpeed dt, summed by the renderer (replaces iTime * pulseSpeed: a change of pulseSpeed never jumps)
uniform float density;       // share of hex edges carrying a trace (0..1)
uniform float scale;         // hex cells across the screen

in vec2 v_fragCoord;
out vec4 fragColor;

const float SIXTH = 1.04719755;   // 60 degrees

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}

vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;

    vec2 p = uv * scale + vec2(t * 0.06, t * 0.035);
    vec4 hx = hexCoords(p);
    vec2 h = hx.xy;
    vec2 cen = hx.zw * vec2(1.0, 1.7320508);
    float ang = atan(h.y, h.x);

    // nearest edge of this cell (normals every 60 degrees, apothem 0.5)
    float k = floor(ang / SIXTH + 0.5);
    vec2 nrm = vec2(cos(k * SIXTH), sin(k * SIXTH));
    float dEdge = 0.5 - dot(h, nrm);
    vec2 eid = floor((cen + nrm * 0.5) * 4.0 + 0.5);          // same id from both cells
    float eh = hash21(eid);
    float onTrace = step(1.0 - density, eh);

    // position along the edge, in a direction both cells agree on
    vec2 tng = vec2(-nrm.y, nrm.x);
    tng *= sign(dot(tng, vec2(1.0, 0.37)));
    float u = dot(h - nrm * 0.5, tng) / 0.57735 + 0.5;
    if (hash21(eid + 7.0) > 0.5) u = 1.0 - u;

    float head = fract(pulseSpeedPhase * mix(0.5, 1.5, hash21(eid + 3.0)) + eh * 9.0) * 2.5 - 0.7;
    float g = head - u;
    float pulse = (g > 0.0 ? exp(-g * 5.0) : exp(g * 50.0)) * onTrace;

    float line = smoothstep(0.05, 0.025, dEdge) * onTrace;

    vec3 col = boardColor * (0.8 + 0.35 * vnoise(p * 5.0));
    col += traceColor * line * 0.55;
    col += pulseColor * line * pulse * 1.8;
    col += pulseColor * exp(-dEdge * 22.0) * pulse * 0.3;

    // pads / vias on some corners, flashing now and then
    float va = floor((ang - 0.5 * SIXTH) / SIXTH + 0.5) * SIXTH + 0.5 * SIXTH;
    vec2 V = vec2(cos(va), sin(va)) * 0.57735;
    float dv = length(h - V);
    float vh = hash21(floor((cen + V) * 4.0 + 0.5) + 1.3);
    float pad = smoothstep(0.085, 0.07, dv) * step(0.5, vh);
    float hole = smoothstep(0.028, 0.038, dv);
    float flash = pow(0.5 + 0.5 * sin(t * (1.0 + vh * 2.0) + vh * 40.0), 12.0);
    col = mix(col, traceColor * 0.9 + pulseColor * flash * 1.5, pad * hole);
    col = mix(col, boardColor * 0.25, pad * (1.0 - hole));

    col *= 1.0 - smoothstep(0.3, 0.5, length(uv)) * 0.5;
    fragColor = vec4(col, 1.0);
}
