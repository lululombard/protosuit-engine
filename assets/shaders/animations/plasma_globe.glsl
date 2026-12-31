#version 300 es
precision highp float;

// Plasma Globe v2 (2026-11-30) - after nimitz's "Plasma Globe" (shadertoy XsjXRm), rebuilt to run at full
// resolution: the original raymarches a volume (19 steps x 4 noise octaves) plus 13 rays x 35 march
// steps for every pixel, only affordable at 1/4 resolution. Here the globe is drawn in 2D:
//  - a dark glass sphere with its reflections, a glowing electrode in the middle
//  - lightning tendrils from the electrode to the glass, wandering (sum of sines along the radius),
//    forking near the glass, a bright spot where each one touches it
//  - a slow plasma haze turning inside (noise texture, 3 taps)
//  - boop: every tendril bends towards one point of the glass, like a finger on a real plasma globe
// Same uniforms as the original.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uNoise;

uniform float speed;          // animation speed (1)
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float numRays;        // tendrils (13)
uniform float squiggliness;   // how much they wander (0.5)
uniform float rotationSpeed;  // drift around the globe (1)
uniform float speed_rotationSpeedPhase; // ∫ speed * rotationSpeed dt, summed by the renderer (replaces iTime * speed * rotationSpeed)
uniform vec3 plasmaColor1;    // tendrils (cyan)
uniform vec3 plasmaColor2;    // haze / outer glow (magenta)
uniform float brightness;     // overall (1)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float TAU = 6.2831853;
const float R = 0.43;           // glass radius (screen radius 0.5)
const float CORE = 0.055;       // electrode radius

float hash11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
// angular distance, wrapped to -pi..pi
float adiff(float a, float b) { return mod(a - b + PI, TAU) - PI; }

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float r = length(p);
    float a = atan(p.y, p.x);
    float t = speedPhase;
    float bt = iBoopTime;
    float touch = (bt >= 0.0) ? smoothstep(0.0, 0.25, bt) * (1.0 - smoothstep(2.5, 3.5, bt)) : 0.0;
    float touchA = -0.6 + 0.5 * sin(floor(iTime - max(bt, 0.0)) * 1.7);     // where the "finger" is

    vec3 col = vec3(0.0);
    if (r < R) {
        float x = r / R;                                       // 0 centre .. 1 glass
        // ---- plasma haze turning inside
        // (cartesian, slowly turned: no seam where the angle wraps)
        float ra = speed_rotationSpeedPhase * 0.05;
        vec2 q = mat2(cos(ra), -sin(ra), sin(ra), cos(ra)) * p * 7.0 + vec2(0.0, -t * 0.3);
        float haze = vnoise(q * 1.3) * 0.6 + vnoise(q * 2.7 + 3.0) * 0.4;
        haze = smoothstep(0.35, 0.85, haze);
        col += plasmaColor2 * haze * 0.18 * (0.4 + 0.6 * x);
        col += plasmaColor2 * 0.06 * smoothstep(0.2, 1.0, x);   // the glass catches the light

        // ---- lightning tendrils
        int n = int(clamp(numRays, 1.0, 24.0));
        float glow = 0.0, cores = 0.0, spots = 0.0;
        for (int i = 0; i < 24; i++) {
            if (i >= n) break;
            float fi = float(i);
            float h1 = hash11(fi + 1.3), h2 = hash11(fi * 3.7 + 2.1);
            // base direction drifting slowly around the globe
            float th = h1 * TAU + speed_rotationSpeedPhase * 0.12 * (h2 - 0.5) * 2.0 + sin(t * 0.3 + fi) * 0.4;
            // boop: bend towards the finger
            th = mix(th, touchA + (h1 - 0.5) * 0.35, touch);
            // a tendril never strays more than ~0.6 rad from its direction: skip the far ones
            // (only 2-3 of them are computed per pixel instead of all)
            bool nearGlass = r > R * 0.85;
            if (abs(adiff(a, th)) > 0.65 && !nearGlass) continue;
            // wander along the radius (more and more towards the glass)
            float w = squiggliness * (sin(x * 9.0 + t * 2.3 + fi * 1.7) * 0.16 + sin(x * 23.0 - t * 4.1 + fi * 3.1) * 0.06);
            float pa = th + w * x * 1.8;
            float d = abs(adiff(a, pa)) * r;                     // distance across the tendril
            float width = 0.003 + 0.004 * (1.0 - x);
            float flick = 0.75 + 0.25 * sin(t * 13.0 + fi * 5.0);
            cores += exp(-d * d / (width * width)) * flick;
            glow += exp(-d * 34.0) * 0.25 * flick;
            // a fork near the glass
            if (x > 0.55) {
                float fa = pa + (h2 - 0.5) * 0.9 * (x - 0.55);
                float df = abs(adiff(a, fa)) * r;
                cores += exp(-df * df / (width * width * 0.6)) * flick * 0.6 * smoothstep(0.55, 0.7, x);
            }
            // spot where it touches the glass
            if (nearGlass) {
                float wg = squiggliness * (sin(9.0 + t * 2.3 + fi * 1.7) * 0.16 + sin(23.0 - t * 4.1 + fi * 3.1) * 0.06);
                float ga = th + wg * 1.8;
                vec2 sp = vec2(cos(ga), sin(ga)) * R * 0.985;
                spots += exp(-length(p - sp) * 60.0) * flick;
            }
        }
        cores *= smoothstep(CORE * 0.8, CORE * 1.6, r);          // starts at the electrode
        vec3 tendril = mix(vec3(1.0), plasmaColor1, smoothstep(0.0, 0.6, x));
        col += tendril * min(cores, 1.6) + plasmaColor1 * glow + mix(plasmaColor1, vec3(1.0), 0.5) * spots * 0.7;

        // ---- the electrode
        float e = exp(-max(r - CORE * 0.6, 0.0) * 28.0);
        col += mix(plasmaColor1, vec3(1.0), 0.6) * e * (0.8 + 0.2 * sin(t * 17.0));
        col = mix(col, vec3(1.0), smoothstep(CORE * 0.7, CORE * 0.4, r) * 0.6);

        // ---- glass: darker edge, a reflection, the rim
        col *= 1.0 - 0.25 * smoothstep(0.85, 1.0, x);
        vec2 rq = p - vec2(-0.16, 0.18);
        col += vec3(0.7, 0.75, 0.9) * 0.10 * smoothstep(0.09, 0.0, length(rq * vec2(1.0, 1.7)) - 0.02);
    }
    // rim of the glass and its soft halo outside
    float rim = exp(-abs(r - R) * 90.0);
    col += mix(plasmaColor2, vec3(1.0), 0.3) * rim * 0.35;
    col += plasmaColor2 * 0.08 * exp(-max(r - R, 0.0) * 25.0) * step(R, r);

    fragColor = vec4(col * brightness, 1.0);
}
