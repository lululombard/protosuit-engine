#version 300 es
precision highp float;

// Hypnosis Classic v2 (2026-11-30) - after avin's shadertoy 3dBSRd (a flat Archimedean spiral).
// Still the hypnosis disc, but with depth and life:
//  - two interleaved arms whose spacing widens towards the rim (the disc seems to tilt into a funnel),
//    so turning it looks like an endless pull inwards
//  - clean edges at any size (antialiasing from the spiral coordinate), no flicker in the middle:
//    the arms melt into a soft glowing pupil instead of turning into noise
//  - slow breathing of the arm width, a soft halo around the bright arm
//  - boop = a snap of the fingers: a white flash ring runs out from the centre and the spiral
//    turns the other way for a moment, then catches its breath again
// Same uniforms as before (speed, spiralScale, foregroundColor, backgroundColor), plus iBoopTime.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;

uniform float speed;          // rotation speed (2)
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float spiralScale;    // spiral tightness (20)
uniform vec3 foregroundColor; // arm colour
uniform vec3 backgroundColor; // gap colour

in vec2 v_fragCoord;
out vec4 fragColor;

const float TAU = 6.28318530718;

// rotate a colour's hue around the grey axis (keeps its brightness)
vec3 hueRot(vec3 c, float a) {
    const vec3 k = vec3(0.57735);
    float ca = cos(a);
    return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca);
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float r = length(p);
    float a = atan(p.x, p.y) / TAU;

    // boop: the spiral turns the other way for a moment (integrated, so no jump)
    float bt = iBoopTime;
    float back = 0.0;
    if (bt >= 0.0) back = 1.6 * (1.0 - exp(-bt * 2.0)) * exp(-bt * 0.6);    // extra phase, comes back to 0
    float phase = speedPhase - back * speed;

    // funnel: radius warped so the arms are tighter in the middle and wider at the rim
    float rw = pow(r, 0.85) * 1.15;
    float breathe = 0.5 + 0.06 * sin(iTime * 0.9);
    float u = a * 2.0 + phase - rw * spiralScale;          // two arms
    float m = fract(u);
    float dEdge = abs(m - 0.5) - (0.5 - breathe * 0.5);    // > 0 on the arm
    float aa = fwidth(u) * 1.2 + 1e-4;
    float arm = smoothstep(-aa, aa, dEdge);

    // a thin spiral turning the other way, drawn only in the gaps: the two motions fight, the eye follows
    float u2 = a * 3.0 - phase * 0.6 - rw * spiralScale * 0.5;
    float l2 = abs(fract(u2) - 0.5);
    float aa2 = fwidth(u2) * 1.2 + 1e-4;
    float thin = (1.0 - smoothstep(0.035 - aa2, 0.035 + aa2, l2)) * (1.0 - arm);

    // colour along the radius: the arm colour at the centre, shifting towards its neighbour hue at the rim
    vec3 fgRim = max(hueRot(foregroundColor, -0.7), 0.0);
    vec3 fg = mix(foregroundColor, fgRim, smoothstep(0.05, 0.5, r));
    // light pulses running outwards along the arms
    float pulse = 0.82 + 0.28 * pow(0.5 + 0.5 * sin(r * 26.0 - iTime * 4.0), 3.0);

    // in the middle the arms melt into a glowing pupil (no aliasing)
    float detail = smoothstep(0.015, 0.07, r);
    float armM = mix(0.5, arm, detail);
    vec3 col = mix(backgroundColor, fg * pulse, armM);
    col = mix(col, mix(fg, backgroundColor, 0.55), thin * detail * 0.55);
    float core = smoothstep(0.045, 0.0, r);
    col = mix(col, foregroundColor * 1.2 + 0.1, core * (0.7 + 0.3 * sin(iTime * 2.0)));
    col *= 1.0 - 0.18 * smoothstep(0.3, 0.5, r);

    // boop flash ring
    if (bt >= 0.0 && bt < 1.5) {
        float ring = exp(-pow((r - bt * 0.55) * 22.0, 2.0)) * (1.0 - bt / 1.5);
        col += vec3(1.0) * ring * 0.9 + foregroundColor * exp(-bt * 6.0) * 0.4;
    }
    fragColor = vec4(col, 1.0);
}
