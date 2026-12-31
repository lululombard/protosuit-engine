#version 300 es
precision highp float;

// HEX - Aperture
// A mechanical iris of six curved metal blades closing on a hexagonal opening, in a screwed metal
// housing. Behind it, a glowing protogen optic (hex lattice, scanning ring, hex pupil). It breathes
// slowly and with the bass, and OPENS WIDE WHEN THE PROTO IS BOOPED (iBoop, sent by the renderer).
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;           // 0..1, boop state (smoothed)
uniform sampler2D iChannel0;   // audio

uniform vec3  bladeColor;      // iris blades (metal)
uniform vec3  coreColor;       // optic behind the iris
uniform vec3  glowColor;       // light of the optic
uniform float openness;        // resting opening (0 = closed, 1 = fully open)
uniform float breathe;         // slow breathing amplitude
uniform float audioReact;      // 0 = ignore the music

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;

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
    float r = length(uv);
    float a = atan(uv.y, uv.x);

    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    bass = bass / 8.0 * audioReact;

    float open = clamp(openness + breathe * 0.08 * sin(t * 0.8) + 0.07 * bass, 0.04, 1.0);
    open = mix(open, 1.0, iBoop);

    const float R = 0.43;                         // housing inner radius
    float s = mix(0.015, 0.39, open);             // apothem of the hexagonal opening
    float twist = (1.0 - open) * 1.2;             // blades turn as the iris closes
    vec2 q = rot(twist) * uv;
    float hq = hexDist(q);
    float inOpen = smoothstep(s + 0.002, s - 0.002, hq);

    // ---- the optic behind the iris
    vec3 core = coreColor * 0.12;
    vec4 hx = hexCoords(uv * 26.0);
    float e = 0.5 - hexDist(hx.xy);
    core += coreColor * smoothstep(0.07, 0.0, e) * (0.18 + 0.18 * sin(t * 1.5 - r * 30.0));
    core += glowColor * exp(-r * r * 35.0) * (0.55 + 1.1 * bass + 0.6 * iBoop);
    core += glowColor * exp(-abs(r - fract(t * 0.35) * 0.42) * 90.0) * 0.3;
    float pupil = smoothstep(0.032, 0.026, hexDist(rot(-t * 0.5) * uv)) * (1.0 - iBoop);
    core *= 1.0 - 0.85 * pupil;

    // ---- six curved blades
    float ba = a - twist - 2.4 * (r - s);
    float fb = fract(ba / (TAU / 6.0));           // 0..1 across a blade
    vec3 blade = bladeColor * (0.3 + 0.55 * fb);
    blade *= 0.55 + 0.45 * smoothstep(0.0, 0.1, fb);                      // shadow under the next blade
    blade += vec3(0.9) * smoothstep(0.94, 1.0, fb) * 0.35;                // lit leading edge
    blade += vec3(0.5) * pow(abs(cos(a + 0.7)), 14.0) * 0.18;             // sheen
    // light spilling on the blade edges. max(): inside the opening this term must not explode - the GPU
    // computes mix(blade, core, 1) as blade + (core - blade), and a huge blade swallows the core (black).
    blade += glowColor * exp(-max(hq - s, 0.0) * 70.0) * (0.5 + bass);

    // ---- housing with six screws
    float ha = (a / TAU + 0.5) * 6.0;
    vec2 sp = vec2((fract(ha) - 0.5) * TAU * 0.465 / 6.0, r - 0.465);
    vec3 housing = vec3(0.08, 0.09, 0.11) * (0.75 + 0.25 * cos(a * 2.0 - 0.6));
    housing = mix(housing, vec3(0.3), smoothstep(0.012, 0.009, length(sp)));
    housing = mix(housing, vec3(0.05), smoothstep(0.003, 0.0015, abs(sp.x)) * step(length(sp), 0.009));
    housing += glowColor * smoothstep(0.003, 0.0, abs(r - R)) * 0.6;

    vec3 col = r < R ? mix(blade, core, inOpen) : housing;
    col *= smoothstep(0.5, 0.49, r);
    fragColor = vec4(col, 1.0);
}
