#version 300 es
precision highp float;

// Hypnosis Tunnel v2 (2026-11-30) - after s23b's shadertoy 4st3WX (a striped 1/r tunnel).
// A hypnotic tunnel you fall into:
//  - twisted checkerboard spiral walls (stripes along the angle, rings along the depth) instead of
//    simple stripes, clean edges at every depth (antialiasing from the tunnel coordinates)
//  - the end of the tunnel wanders slowly, so the tunnel bends and sways like a throat
//  - real depth: the far end fades into the background colour, waves of light rush towards you
//  - boop: the tunnel lunges forward and flashes
// Same uniforms as before (speed, intensity, darkness, tunnelColor, backgroundColor), plus iBoopTime.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;

uniform float speed;          // fall speed (1)
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float intensity;      // depth / twist (1)
uniform float darkness;       // darkness at the end of the tunnel (0 = bright)
uniform vec3 tunnelColor;     // walls
uniform vec3 backgroundColor; // other half of the checker

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265359;

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y * 2.0;
    float bt = iBoopTime;
    float lunge = bt >= 0.0 ? (1.0 - exp(-bt * 3.0)) * 1.2 : 0.0;          // extra distance travelled on a boop
    float t = speedPhase + lunge;

    // the end of the tunnel wanders: offset that grows with depth bends the tunnel
    vec2 wander = vec2(sin(iTime * 0.37), cos(iTime * 0.29)) * 0.18;
    float r0 = length(p);
    vec2 q = p - wander * smoothstep(0.9, 0.0, r0);
    float r = max(length(q), 1e-3);

    float depth = intensity / r;                         // tunnel coordinate along its length
    float ang = atan(q.y, q.x) / PI;                     // -1..1
    // two spirals of opposite hands, turning against each other: their crossing weaves a lattice of
    // diamonds spiralling into the tunnel (the original had one set of stripes)
    float u = ang * 3.0 + depth * 1.1 - t * 1.0;
    float v = ang * 3.0 - depth * 1.1 - t * 0.55;
    float s = sin(u * PI) * sin(v * PI);
    float aa = fwidth(s) * 1.0 + 1e-4;
    float checker = smoothstep(-aa, aa, s);
    // a thin bright seam between the cells
    float seam = 1.0 - smoothstep(0.0, aa * 3.0 + 0.04, abs(s));

    // fog towards the end of the tunnel (small radius = far)
    float fog = smoothstep(0.0, 0.55, r) ;
    fog = mix(fog, fog * fog, darkness);
    // rushing light waves along the depth
    float wave = pow(0.5 + 0.5 * sin(depth * 0.6 - t * 3.0), 12.0);

    vec3 col = mix(backgroundColor, tunnelColor, checker);
    col = mix(backgroundColor * 0.3, col, fog);
    col += tunnelColor * wave * 0.35 * fog;
    col += tunnelColor * seam * 0.25 * fog;
    // slight bright rim at the mouth of the tunnel
    col *= 0.85 + 0.25 * smoothstep(0.5, 1.0, r0);
    if (bt >= 0.0) col += tunnelColor * exp(-bt * 5.0) * 0.5;
    fragColor = vec4(col, 1.0);
}
