// Original shader by Miggy
// Circular "screen" + evenly spaced oval LEDs on the border
// Infinite-mirror style repeats with "light coming through" effect
//
// v2 (2026-11-30): same picture, ~20x cheaper. The original summed all 64 reflected LED rings for every
// pixel, but an LED's glow is cut off (glowCutoff) well before the next ring, so only the two rings
// around a pixel can light it: they are found directly from the pixel's radius (rings are spaced
// geometrically, so the ring index is a logarithm) and only those 2 are evaluated. Runs at full
// resolution. Additions: each reflection tints the light very slightly green, like a real mirror
// (mirrorTint, 0 = off), and a boop sends a pulse of white light down the tunnel.

#version 300 es
precision highp float;

// Standard uniforms
uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;      // s since the last boop started (-1 = never)

// Custom uniforms
uniform float ledCount;       // number of LEDs around the circle
uniform float travelSpeed;    // camera push-in speed (rings/sec)
uniform float travelSpeedPhase;      // ∫ travelSpeed dt, summed by the renderer (replaces iTime * travelSpeed: a change of travelSpeed never jumps)
uniform float rotateSpeed;    // color rotation speed (rotations/sec)
uniform float rotateSpeedPhase;      // ∫ rotateSpeed dt, summed by the renderer (replaces iTime * rotateSpeed: a change of rotateSpeed never jumps)
uniform float depthFade;      // darkening per ring (0..1)
uniform float depthCurve;     // fade curve (lower = smoother falloff)
uniform float glowStrength;   // halo brightness
uniform float brightness;     // overall exposure
uniform vec3  colorA;         // gradient color A
uniform vec3  colorB;         // gradient color B
uniform float bgGlow;         // background illumination from LEDs
uniform float bgFadeCurve;    // background fade curve (lower = smoother)
uniform float mirrorTint;     // green tint added by each reflection (real mirrors do this), 0 = off
uniform float boopPulse;      // strength of the boop light pulse, 0 = off

in vec2 v_fragCoord;
out vec4 fragColor;

#define PI 3.141592653589793
#define MAX_REPEATS 64

void main()
{
    vec2 fragCoord = v_fragCoord;
    // Aspect-correct coordinates (circle stays a circle on any resolution)
    vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float r = length(p);

    // ---- Circular screen mask ----
    float screenR = 0.48;
    float aaR = max(fwidth(r), 1e-6);
    float insideScreen = 1.0 - smoothstep(screenR, screenR + aaR, r);
    if (insideScreen <= 0.0) {
        fragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
    }

    // ---- Fixed parameters ----
    float ledFill  = 0.7;
    float blurStep = 0.30;
    float ringFill = 0.90;

    float ledCountS = max(1.0, floor(ledCount + 0.5));

    // ---- LED geometry ----
    float borderR = screenR - 0.03;
    float sxBase = 0.030;
    float syBase = 0.014;
    float aspect = syBase / sxBase;

    // ---- "Light coming through" look ----
    float ledIntensity = 5.0;
    float glowGaussian = 140.0;
    float glowPower    = 0.75;
    float satBoost     = 4.0;
    float gamma        = 0.7;
    float glowCutoff   = 0.95;

    // ---- Polar coords (seam-free) ----
    float ang = (r > 1e-6) ? atan(p.y, p.x) : 0.0;
    float stepAng = 2.0 * PI / ledCountS;
    float ang01 = ang < 0.0 ? ang + 2.0 * PI : ang;
    float local = fract(ang01 / stepAng) - 0.5;

    float px = 1.0 / iResolution.y;

    float denom = float(MAX_REPEATS - 1);
    float endR  = 0.001;
    float reflectEff0 = pow(endR / borderR, 1.0 / denom);
    float logQ = log(reflectEff0);

    float rimMargin = 0.02;
    float ratio = (screenR + rimMargin) / borderR;
    float outerExtraGeo = -log(max(ratio, 1.000001)) / logQ;
    float period = max(denom + outerExtraGeo, 1.0);

    float angleT = fract(ang01 / (2.0 * PI) + rotateSpeedPhase);
    float angleCoord = 0.5 - 0.5 * cos(2.0 * PI * angleT);
    float baseT = smoothstep(0.0, 1.0, angleCoord);
    vec3 baseColor = mix(colorA, colorB, baseT);

    float bgFade = pow(smoothstep(0.0, screenR, r), bgFadeCurve);
    vec3 col = baseColor * bgGlow * bgFade;

    // boop: a pulse travelling down the tunnel (in ring index units)
    float pulseAt = iBoopTime >= 0.0 ? iBoopTime * 22.0 - 2.0 : -100.0;
    float pulseFade = iBoopTime >= 0.0 ? exp(-iBoopTime * 0.9) * boopPulse : 0.0;

    // ---- only the rings next to this radius can light it ----
    float T = travelSpeedPhase;
    float x = log(max(r, 1e-5) / borderR) / logQ;          // continuous ring index of this radius
    float ic = mod(x + T, period);                           // which loop index i sits here
    float i0 = floor(ic);

    // the two rings bracketing this radius (a glow never reaches past the next ring)
    for (int k = 0; k <= 1; k++)
    {
        float fi = i0 + float(k);
        // ring indices only exist in 0..63: wrap the candidate onto an existing ring
        if (fi < 0.0) fi += float(MAX_REPEATS);
        if (fi > denom) fi -= float(MAX_REPEATS);

        float depthIndex = fi - T;
        float idxWrap = mod(depthIndex + outerExtraGeo, period) - outerExtraGeo;

        float ringR = borderR * pow(reflectEff0, idxWrap);
        float depth = max(idxWrap, 0.0);
        float s = ringR / borderR;
        float slotArc = ringR * stepAng;

        float sx = min(sxBase * s, 0.5 * slotArc * ledFill);
        sx = max(sx, 0.0012 * s);
        float sy = sx * aspect;
        float stepR = ringR - ringR * reflectEff0;
        float syMax = 0.5 * stepR * ringFill;
        if (sy > syMax) { sy = syMax; sx = sy / aspect; }

        if (max(sx, sy) < px) continue;

        float dt = local * slotArc;
        float dr = r - ringR;
        float d0 = length(vec2(dt / sx, dr / sy)) - 1.0;
        float aa = 1.5 * px / max(min(sx, sy), 1e-6);

        float core = smoothstep(aa, -aa, d0);
        float dist = max(d0, 0.0);
        float g = glowGaussian / (1.0 + depth * blurStep);
        float glow = pow(exp(-dist * dist * g), glowPower);
        glow *= smoothstep(glowCutoff, 0.0, dist);

        float atten = pow(depthFade, pow(depth, depthCurve));

        float radial01 = 1.0 - clamp((ringR - endR) / (borderR - endR), 0.0, 1.0);
        vec3 radialColor = mix(colorA, colorB, smoothstep(0.0, 1.0, radial01));
        vec3 ledColor = mix(baseColor, radialColor, 0.35);
        // each bounce in a real mirror loses a little red and blue
        ledColor *= mix(vec3(1.0), vec3(0.93, 1.0, 0.95), clamp(mirrorTint * depth * 0.25, 0.0, 1.0));
        // boop pulse: the ring the pulse is passing flashes white
        float pz = exp(-pow(depth - pulseAt, 2.0) * 0.5) * pulseFade;
        ledColor = mix(ledColor, vec3(1.0), clamp(pz, 0.0, 1.0)) * (1.0 + pz * 1.5);

        col += ledColor * atten * (ledIntensity * core + glowStrength * glow);
    }

    float vignette = smoothstep(0.0, screenR, r);
    vignette = 1.0 - 0.20 * vignette * vignette;

    col *= brightness;
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float mappedLum = lum / (1.0 + lum);
    col *= mappedLum / max(lum, 1e-6);
    col = mix(vec3(mappedLum), col, satBoost);
    col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / gamma));
    col *= insideScreen * vignette;

    fragColor = vec4(col, 1.0);
}
