#version 300 es
precision highp float;

// Liquicity Nebula Flight — camera flying forward through distinct nebula
// cloud formations (true perspective: near clouds grow and rush past,
// far clouds are small and slow), logo floating at the center, static
// starfield behind, fixed user-chosen cloud color.
// Created by Miggy

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uLogo;
uniform sampler2D uNoise;      // 256x256 random values (assets/images/noise256.png), repeats

// MQTT-controllable uniforms
uniform float flightSpeed;    // Overall speed of the forward flight
uniform float flightSpeedPhase;      // ∫ flightSpeed dt, summed by the renderer (replaces iTime * flightSpeed: a change of flightSpeed never jumps)
uniform float density;        // Cloud opacity multiplier
uniform vec3  cloudColor;     // Fixed base color for the nebula clouds
uniform float dustStrength;   // How much dark/dense zones block light and stars (0 = no dust, 1 = opaque)
uniform float horizonBand;    // Width of the dense "galactic plane" band
uniform float starDensity;    // Density of the static background stars
uniform float logoScale;      // Size of the center logo
uniform float glowIntensity;  // Strength of the glow halo behind the logo
uniform float cloudSharpness; // Edge definition: high = distinct blobs, low = soft/foggy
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

vec2 hash22(vec2 p) {
    float h1 = hash21(p);
    float h2 = hash21(p + vec2(37.7, 91.3) + h1);
    return vec2(h1, h2);
}

// Value noise read from a random texture instead of 4 hash computations per call (~37 calls per
// pixel). The smoothstep weight is applied to the sample position, so the GPU's bilinear filter does
// the same smooth interpolation between the 4 lattice values in a single texture read.
float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}

// Rotating octaves so the value-noise lattice doesn't line up the same way
// at every scale (that alignment is what produces hard diagonal streaks
// instead of soft cloud shapes).
const mat2 OCTAVE_ROT = mat2(0.5735, -0.8192, 0.8192, 0.5735); // ~55 degrees

// Folds plain value-noise into thin bright ridges instead of soft round
// humps — this is what makes wispy/thread-like nebula shapes instead of
// blobs, and it's the same cost as plain noise (just a fold + square).
float ridge(vec2 p) {
    float n = 1.0 - abs(noise(p) * 2.0 - 1.0);
    return n * n;
}

float fbmRidged(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
        sum += amp * ridge(p);
        p = OCTAVE_ROT * p * 2.02 + vec2(4.7, 1.9);
        amp *= 0.55;
    }
    return sum;
}

// Cheap single-octave domain warp: distorting the sample point before
// the ridged fbm is what turns straight ridges into torn, swirly wisps.
// Two raw noise() taps — much cheaper than a second full fbm pass.
vec2 warp(vec2 p, float strength) {
    float wx = noise(p * 0.6 + 5.2) - 0.5;
    float wy = noise(p * 0.6 + 91.3) - 0.5;
    return p + vec2(wx, wy) * strength;
}

float starField(vec2 uv, float density_) {
    vec2 grid = uv * density_;
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;

    float h = hash21(cell);
    vec2 sPos = hash22(cell + 13.7) * 0.8 - 0.4;
    float dist = length(local - sPos);

    // Fixed (non-animated) star brightness — size still varies per star via h.
    float sz = 0.012 + h * 0.014;
    float star = smoothstep(sz, 0.0, dist);

    return (h > 0.55) ? star : 0.0;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);

    float camDepth = flightSpeedPhase;
    // Slow lateral camera drift, in world units (not affected by perspective).
    vec2 camPos = vec2(sin(camDepth * 0.05), cos(camDepth * 0.037)) * 1.2;

    const int LAYERS = 6;
    const float MAXDIST = 6.0;  // world distance a cloud is "born" at
    const float MINDIST = 0.35; // world distance a cloud has flown past camera
    const float CYCLE_RATE = 0.05;

    // Cloud density falls off radially from screen center — dense where
    // we're flying straight into them, fading smoothly outward. The radius
    // itself is warped by a coarse noise field so the mass reads as an
    // irregular nebula silhouette instead of a mathematically perfect disc.
    float radialWarp = 1.0 + (noise(uv * 1.3 + 7.0) - 0.5) * 0.7;
    float radialDist = length(uv) * radialWarp / max(horizonBand, 0.05);
    float band = exp(-radialDist * radialDist);

    // cloudSharpness reshapes the ridge curve: low = boosted/soft & foggy,
    // high = suppressed except near-peak = thin bright filaments.
    float sharpPow = mix(0.6, 1.8, clamp((cloudSharpness - 0.3) / 2.2, 0.0, 1.0));

    vec3 col = vec3(0.0);
    float darkAccum = 0.0;
    for (int i = 0; i < LAYERS; i++) {
        float layerPhaseOffset = float(i) / float(LAYERS);
        float cyclePos = camDepth * CYCLE_RATE + layerPhaseOffset;
        float phase = fract(cyclePos);
        float sliceID = floor(cyclePos);

        // Each slice is "born" far away and flies toward the camera as
        // phase advances, then respawns far away again — staggered per
        // layer so several clouds are always in flight at once.
        float z = mix(MAXDIST, MINDIST, phase);

        // True perspective: world position = screen position * distance.
        // Close clouds (small z) collapse the whole screen onto a tiny
        // patch of the noise field, so a single cloud fills the view as it
        // rushes past; distant clouds (large z) spread the screen across a
        // wide patch, so they look small and packed together.
        vec2 rnd = hash22(vec2(sliceID * 1.37 + float(i) * 3.1, float(i) * 7.91 + sliceID * 0.71));
        vec2 sliceOffset = (rnd - 0.5) * 30.0;
        vec2 p = (uv * z + camPos) * 0.6 + sliceOffset;

        vec2 pw = warp(p * 0.5, 0.8);
        float raw = clamp(fbmRidged(pw), 0.0, 1.0);

        // Fade in as a slice spawns far away, fade out well before it gets
        // close enough to fill the whole screen with one near-uniform patch
        // of noise (true perspective collapses the screen onto a tiny patch
        // as z shrinks) — a wide fadeOut window keeps that close-up moment
        // from reading as an abrupt full-frame light/pattern swing.
        float fadeIn = 1.0 - smoothstep(MAXDIST * 0.55, MAXDIST * 0.92, z);
        float fadeOut = smoothstep(0.0, MINDIST * 5.0, z);
        float fade = fadeIn * fadeOut;

        // Contrast curve on the SAME field for both ends: high ridges become
        // bright luminous zones, low valleys become opaque dark zones, and
        // the broad middle stays low/see-through. Dark and bright therefore
        // always sit in the same noise structure — no independent pattern
        // drifting across the clouds on its own.
        float contrasted = smoothstep(0.18, 0.82, raw);
        float layerSharp = max(sharpPow + (rnd.x - 0.5) * 0.4, 0.2);
        float bright = pow(contrasted, layerSharp);
        float cloud = bright * density * band;

        float darkness = smoothstep(0.38, 0.05, raw);
        darkAccum += darkness * band * fade;

        // Fixed base color, with mild per-layer brightness variation so
        // layers still read as distinct instead of one flat wash.
        vec3 layerColor = cloudColor * (0.65 + 0.35 * rnd.y);
        col += layerColor * cloud * fade;
    }

    // Opaque dust: darken wherever the accumulated valleys say there's dust
    // in front of the light, same structure as the bright ridges above.
    // dustStrength is the live "how much dust" mix: 0 = clouds ignore dust
    // entirely, 1 = dense zones go fully black/opaque.
    float dustOpacity = clamp(darkAccum, 0.0, 1.0) * clamp(dustStrength, 0.0, 1.0);
    col *= mix(1.0, 0.03, dustOpacity);

    // Soft tonemap so overlapping clouds don't blow out to flat white.
    col = col / (1.0 + col * 0.5);

    // Static background starfield (fixed in screen space, no animation).
    // Occluded by dustOpacity so dark/dense dust zones actually block stars
    // behind them instead of stars punching straight through — only the
    // genuinely low-density (non-dark, non-bright) gaps stay see-through.
    float s1 = starField(uv, mix(4.0, 10.0, clamp(starDensity, 0.0, 2.0) * 0.5));
    float s2 = starField(uv * 1.7 + 11.3, mix(4.0, 10.0, clamp(starDensity, 0.0, 2.0) * 0.5) * 0.6);
    float starVis = (1.0 - clamp(length(col), 0.0, 1.0) * 0.5) * (1.0 - dustOpacity);
    col += vec3(clamp(s1 + s2 * 0.7, 0.0, 1.0)) * starVis;

    // Glow halo behind the logo, brightened by whatever cloud color sits there.
    float centerDist = length(uv);
    float halo = exp(-centerDist * centerDist * 3.0) * glowIntensity;
    col += cloudColor * halo * 0.6;

    // Center logo, alpha-blended over the nebula.
    vec2 logoUV = uv / (0.35 * max(logoScale, 0.01)) + 0.5;
    if (logoUV.x > 0.0 && logoUV.x < 1.0 && logoUV.y > 0.0 && logoUV.y < 1.0) {
        vec4 logo = texture(uLogo, logoUV);
        col = mix(col, applyImageTint(logo.rgb, logoTint), logo.a);
    }

    fragColor = vec4(col, 1.0);
}
