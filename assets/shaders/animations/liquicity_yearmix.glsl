#version 300 es
precision highp float;

// Liquicity Yearmix — camera flying through an evolving volumetric nebula,
// logo floating at the center, static starfield behind, palette shifting
// hue every ~60-90s.
// Created by Miggy

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uLogo;
uniform sampler2D uNoise;      // 256x256 random values (assets/images/noise256.png), repeats

// MQTT-controllable uniforms
uniform float flightSpeed;   // Overall speed of the flight into the volume
uniform float flightSpeedPhase;      // ∫ flightSpeed dt, summed by the renderer (replaces iTime * flightSpeed: a change of flightSpeed never jumps)
uniform float density;       // Cloud coverage / thickness
uniform float colorSpeed;    // How fast the nebula palette drifts through hues
uniform float colorSpeedPhase;       // ∫ colorSpeed dt, summed by the renderer (replaces iTime * colorSpeed: a change of colorSpeed never jumps)
uniform float horizonBand;   // Width of the dense "galactic plane" band
uniform float starDensity;   // Density of the static background stars
uniform float logoScale;     // Size of the center logo
uniform float glowIntensity; // Strength of the glow halo behind the logo
uniform vec3 logoTint;       // Recolors uLogo; white (1,1,1) = original image colors untouched

in vec2 v_fragCoord;
out vec4 fragColor;

// Recolors a sampled image by its luminance so black/white source art stays
// visible under any tint. Left as original colors when tint is white (default).
vec3 applyImageTint(vec3 rgb, vec3 tint) {
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float isTinted = step(0.02, distance(tint, vec3(1.0)));
    return mix(rgb, luma * tint, isTinted);
}

float hash31(vec3 p) {
    p = fract(p * vec3(443.897, 441.423, 437.195));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
}

// 3D value noise from the 2D noise texture instead of 8 hash computations per call: the G channel is
// the R channel shifted by (37, 17), i.e. the next z slice, so one bilinear read gives both slices
// (same smooth interpolation in x, y, then z).
float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    vec2 uv = i.xy + vec2(37.0, 17.0) * i.z + u.xy;
    vec2 rg = texture(uNoise, (uv + 0.5) / 256.0).rg;
    return mix(rg.x, rg.y, u.z);
}

// fbm3: rotate the XY plane between octaves so the value-noise lattice
// doesn't line up the same way at every scale — that alignment is what
// produced the hard diagonal streaks instead of soft cloud shapes. Z keeps
// advancing so the volume actually morphs as the camera pushes deeper in,
// instead of a flat image sliding sideways.
const mat2 OCTAVE_ROT = mat2(0.5735, -0.8192, 0.8192, 0.5735); // ~55 degrees
float fbm3(vec3 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
        sum += amp * noise3(p);
        p.xy = OCTAVE_ROT * p.xy * 2.0;
        p.z = p.z * 2.0 + 3.1;
        amp *= 0.55;
    }
    return sum;
}

// Inigo Quilez style cosine palette: cycles smoothly through an endless
// sequence of nebula hues (amber, teal, blue, violet...) forever.
vec3 palette(float t) {
    vec3 a = vec3(0.55, 0.45, 0.55);
    vec3 b = vec3(0.45, 0.45, 0.45);
    vec3 c = vec3(1.0, 0.9, 1.1);
    vec3 d = vec3(0.0, 0.15, 0.30);
    return a + b * cos(6.28318 * (c * t + d));
}

float starField(vec2 uv, float density_, float time) {
    vec2 grid = uv * density_;
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;

    float h = hash31(vec3(cell, 0.0));
    vec2 sPos = vec2(hash31(vec3(cell + 13.7, 1.0)), hash31(vec3(cell + 97.3, 2.0))) * 0.8 - 0.4;
    float dist = length(local - sPos);

    float sz = 0.012 + h * 0.014;
    float twinkle = 0.6 + 0.4 * sin(time * (0.5 + h * 1.5) + h * 6.28318);
    float star = smoothstep(sz, 0.0, dist) * twinkle;

    return (h > 0.55) ? star : 0.0;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);

    float t = flightSpeedPhase;

    // Camera wanders slowly across the volume's XY plane (bounded path)
    // while continuously pushing forward in Z. That forward push is what
    // makes the nebula genuinely morph, as if flying deeper into an
    // ever-changing gas cloud, rather than a flat picture sliding past.
    vec2 camPos = vec2(sin(t * 0.05), cos(t * 0.037)) * 1.4;
    float camDepth = t * 0.12;

    float colorPhase = colorSpeedPhase * 0.012;

    vec3 col = vec3(0.0);
    const int LAYERS = 4;
    for (int i = 0; i < LAYERS; i++) {
        float depth = float(i) / float(LAYERS - 1); // 0 = far, 1 = near

        float layerScale = mix(0.8, 2.2, depth);      // near layers = coarser, bigger blobs up close
        float layerDepthSpeed = mix(0.4, 1.4, depth); // near layers morph faster (parallax)
        float layerFade = mix(0.28, 1.0, depth);

        vec3 p3 = vec3((uv + camPos * mix(0.4, 1.2, depth)) * layerScale,
                        camDepth * layerDepthSpeed + float(i) * 7.3);

        float n = fbm3(p3);
        n = smoothstep(0.18, 0.82, n);

        // Denser near a horizontal "galactic plane" band, like flying
        // along the arm of a galaxy rather than through uniform fog.
        float bandCenter = sin(iTime * 0.02) * 0.15;
        float bandOffset = (uv.y - bandCenter) / max(horizonBand, 0.05);
        float band = exp(-bandOffset * bandOffset);
        n *= mix(0.45, 1.0, band);

        vec3 layerCol = palette(colorPhase + depth * 0.3 + n * 0.3);
        col += layerCol * n * layerFade * density * 0.8;
    }

    // Soft tonemap so overlapping layers don't blow out to flat white.
    col = col / (1.0 + col * 0.5);

    // Static background starfield (fixed in screen space, only twinkles).
    float s1 = starField(uv, mix(4.0, 10.0, clamp(starDensity, 0.0, 2.0) * 0.5), iTime);
    float s2 = starField(uv * 1.7 + 11.3, mix(4.0, 10.0, clamp(starDensity, 0.0, 2.0) * 0.5) * 0.6, iTime + 5.0);
    col += vec3(clamp(s1 + s2 * 0.7, 0.0, 1.0)) * (1.0 - clamp(length(col), 0.0, 1.0) * 0.5);

    // Glow halo behind the logo, brightened by whatever cloud color sits there.
    float centerDist = length(uv);
    float halo = exp(-centerDist * centerDist * 3.0) * glowIntensity;
    col += palette(colorPhase) * halo * 0.6;

    // Center logo, alpha-blended over the nebula.
    vec2 logoUV = uv / (0.35 * max(logoScale, 0.01)) + 0.5;
    if (logoUV.x > 0.0 && logoUV.x < 1.0 && logoUV.y > 0.0 && logoUV.y < 1.0) {
        vec4 logo = texture(uLogo, logoUV);
        col = mix(col, applyImageTint(logo.rgb, logoTint), logo.a);
    }

    fragColor = vec4(col, 1.0);
}
