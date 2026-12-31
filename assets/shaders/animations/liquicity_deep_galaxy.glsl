#version 300 es
precision highp float;

// Liquicity Deep Galaxy — Saturday night theme: a bioluminescent nebula
// drifting like a slow underwater current, sunlight/moonlight caustics
// rippling from above, glowing plankton drifting in the dark, and bubbles
// rising past the Liquicity logo. Tuned to complement electric-blue fur:
// deep electric blue as the base, teal/cyan bioluminescence as the glow.
//
// Perf note: this is the cheap 2D-layered sibling of liquicity_nebula_flight
// (3 fbm octaves x 3 layers here vs 4 octaves x 6 layers there, no true
// perspective divide, caustics/bubbles are pure sin/hash math with no noise
// calls) — it should carry a bit more headroom, but render_scale is still
// set below 1.0 since this runs on Pi GPUs.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uLogo;
uniform sampler2D uNoise;      // 256x256 random values (assets/images/noise256.png), repeats

// MQTT-controllable uniforms
uniform float flowSpeed;      // Overall speed of the current/nebula drift
uniform float flowSpeedPhase;        // ∫ flowSpeed dt, summed by the renderer (replaces iTime * flowSpeed: a change of flowSpeed never jumps)
uniform float density;        // Nebula cloud opacity multiplier
uniform vec3  deepColor;      // Base deep-water / nebula color (electric blue)
uniform vec3  glowColor;      // Bioluminescent glow color (plankton, caustics, halo)
uniform vec3  accentColor;    // Sparse bioluminescent accent (Liquicity brand flecks)
uniform float causticStrength;// Strength of the surface-light caustic ripples
uniform float causticSpeed;   // Speed of the caustic shimmer
uniform float causticSpeedPhase;     // ∫ causticSpeed dt, summed by the renderer (replaces iTime * causticSpeed: a change of causticSpeed never jumps)
uniform float planktonDensity;// Density of drifting bioluminescent specks
uniform float bubbleAmount;   // Visibility of rising bubbles
uniform float vignette;       // Depth darkening strength at the edges
uniform float logoScale;      // Size of the center logo
uniform float glowIntensity;  // Strength of the glow halo behind the logo
uniform float logoOpacity;    // Visibility of the center logo (0 = hidden)
uniform vec3  logoTint;       // Recolors uLogo; white (1,1,1) = original image colors untouched

in vec2 v_fragCoord;
out vec4 fragColor;

// Recolors a sampled image by its luminance so black/white source art stays
// visible under any tint. Left as original colors when tint is white (default).
vec3 applyImageTint(vec3 rgb, vec3 tint) {
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float isTinted = step(0.02, distance(tint, vec3(1.0)));
    return mix(rgb, luma * tint, isTinted);
}

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

// Value noise read from a random texture instead of 4 hash computations per call. The smoothstep
// weight is applied to the sample position, so the GPU's bilinear filter does the same smooth
// interpolation between the 4 lattice values in a single texture read.
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}

const mat2 OCTAVE_ROT = mat2(0.5735, -0.8192, 0.8192, 0.5735); // ~55 degrees

// 3-octave fbm — one octave cheaper than the nebula_flight sibling since
// this shader also pays for caustics + plankton + bubbles on top.
float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 3; i++) {
        sum += amp * noise(p);
        p = OCTAVE_ROT * p * 2.02 + vec2(3.1, 7.2);
        amp *= 0.55;
    }
    return sum;
}

// Single cheap domain warp so the fbm reads as a drifting current instead
// of a static tiled pattern.
vec2 warp(vec2 p, float strength) {
    float wx = noise(p * 0.6 + 5.2) - 0.5;
    float wy = noise(p * 0.6 + 91.3) - 0.5;
    return p + vec2(wx, wy) * strength;
}

// Bioluminescent nebula: a few soft cloud layers drifting sideways and
// slowly upward (the underwater "current"), tinted from deepColor at low
// density to glowColor where the cloud is brightest.
vec3 nebulaField(vec2 uv, float t) {
    vec2 flow = vec2(sin(t * 0.05) * 0.15, t * 0.05);
    vec3 col = vec3(0.0);

    for (int i = 0; i < 3; i++) {
        float fi = float(i);
        vec2 p = uv * (1.5 + fi * 0.8) + flow * (1.0 + fi * 0.35) + fi * 17.3;
        vec2 pw = warp(p, 0.6);
        float n = fbm(pw);
        float shape = smoothstep(0.32, 0.82, n);
        vec3 layerCol = mix(deepColor, glowColor, clamp(n * 1.3 - 0.15, 0.0, 1.0));
        col += layerCol * shape * (0.55 / (fi + 1.0));
    }

    return col * density;
}

// Classic cheap caustic ripple: crossed sine grids, no noise() calls.
// Light shafts fade out toward the bottom of the frame (light from above).
float caustics(vec2 p, float t) {
    vec2 q = p * 6.0;
    float v = sin(q.x + t)
            + sin(q.y * 1.3 - t * 1.15)
            + sin((q.x + q.y) * 0.8 - t * 0.8)
            + sin((q.x - q.y) * 0.9 + t * 1.2);
    v = abs(v) * 0.25;
    float rays = pow(1.0 - clamp(v, 0.0, 1.0), 5.0);
    float depthFade = smoothstep(-0.9, 0.5, p.y) * 0.7 + 0.3;
    return rays * depthFade;
}

// Drifting bioluminescent plankton — same tiled-hash star trick used
// elsewhere in this repo, just recolored and slowly drifting.
float plankton(vec2 uv, float dens, float t) {
    vec2 grid = uv * dens;
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;

    float h = hash21(cell);
    vec2 driftDir = vec2(hash21(cell + 5.1), hash21(cell + 8.3)) * 2.0 - 1.0;
    vec2 sPos = driftDir * 0.35 * sin(t * 0.15 + h * 6.283);
    float dist = length(local - sPos);

    float sz = 0.01 + h * 0.02;
    float twinkle = 0.4 + 0.6 * sin(t * (1.0 + h * 2.5) + h * 6.283);
    float spark = smoothstep(sz, 0.0, dist) * twinkle;

    return (h > 0.6) ? spark : 0.0;
}

// Fixed small count of rising bubbles. Their per-bubble parameters (speed, phase, x, radius) are
// constants, precomputed from the original hash21(seed) formulas instead of 4 hashes per bubble and
// per pixel; the rim is only evaluated for pixels inside a bubble.
const float B_SPEED[10] = float[10](1.307605, 1.259155, 0.641174, 1.342624, 0.514722, 0.643262, 0.913306, 1.237128, 1.293838, 1.094580);
const float B_PHASE[10] = float[10](0.618103, 0.747681, 0.688477, 0.710938, 0.230042, 0.069092, 0.851562, 0.023926, 0.638000, 0.887814);
const float B_X[10] = float[10](0.890991, -0.686426, 0.510645, 0.725977, -0.378369, -0.026038, -0.569971, 0.166992, 0.164355, -0.326074);
const float B_R[10] = float[10](0.024810, 0.023785, 0.010380, 0.008224, 0.010802, 0.017615, 0.013880, 0.017163, 0.010123, 0.021707);
vec3 bubbles(vec2 uv, float t) {
    vec3 col = vec3(0.0);
    for (int i = 0; i < 10; i++) {
        float fi = float(i);
        float phase = fract(t * 0.05 * B_SPEED[i] + B_PHASE[i]);
        float y = mix(-1.2, 1.2, phase);
        float x = B_X[i] + sin(t * 0.6 + fi * 2.1) * 0.04;
        float r = B_R[i];
        float d = length(uv - vec2(x, y));
        if (d < r) {
            float rim = smoothstep(r, r * 0.55, d) - smoothstep(r * 0.55, r * 0.15, d);
            float fadeEdges = smoothstep(1.25, 0.9, abs(y));
            col += vec3(rim) * fadeEdges;
        }
    }
    return col;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);

    float t = flowSpeedPhase;

    // Deep abyss gradient: near-black at the bottom, a hint of deepColor
    // rising toward the (implied) surface at the top.
    vec3 col = mix(vec3(0.0, 0.0, 0.01), deepColor * 0.12, smoothstep(-1.0, 0.6, uv.y));

    col += nebulaField(uv, t);

    float caust = caustics(uv, causticSpeedPhase) * causticStrength;
    col += mix(glowColor, vec3(1.0), 0.5) * caust;

    float p1 = plankton(uv, mix(6.0, 16.0, clamp(planktonDensity, 0.0, 2.0) * 0.5), iTime);
    float p2 = plankton(uv * 1.6 + 9.1, mix(6.0, 16.0, clamp(planktonDensity, 0.0, 2.0) * 0.5) * 0.6, iTime * 0.8 + 3.0);
    vec3 planktonCol = mix(glowColor, accentColor, 0.4);
    col += planktonCol * clamp(p1 + p2 * 0.7, 0.0, 1.0);

    col += mix(glowColor, vec3(1.0), 0.6) * bubbles(uv, iTime) * bubbleAmount;

    // Soft tonemap so overlapping glow doesn't blow out to flat white.
    col = col / (1.0 + col * 0.5);

    // Glow halo behind the logo, tinted by the bioluminescent color.
    float centerDist = length(uv);
    float halo = exp(-centerDist * centerDist * 3.0) * glowIntensity;
    col += glowColor * halo * 0.6;

    // Center logo, alpha-blended over the scene.
    vec2 logoUV = uv / (0.35 * max(logoScale, 0.01)) + 0.5;
    if (logoUV.x > 0.0 && logoUV.x < 1.0 && logoUV.y > 0.0 && logoUV.y < 1.0) {
        vec4 logo = texture(uLogo, logoUV);
        col = mix(col, applyImageTint(logo.rgb, logoTint), logo.a * clamp(logoOpacity, 0.0, 1.0));
    }

    float vig = 1.0 - clamp(vignette, 0.0, 1.0) * smoothstep(0.3, 1.15, centerDist);
    col *= vig;

    fragColor = vec4(col, 1.0);
}
