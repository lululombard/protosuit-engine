#version 300 es
precision highp float;

// Aurora Waves — two glowing ribbons of light drifting across a
// dark-navy-to-cyan gradient, each ribbon built from a pair of layered
// sine waves so the highlight line snakes rather than repeats cleanly.
// Ported from a Shadertoy-style snippet (mainImage/iTime/iResolution) to
// this repo's uniform/entrypoint convention; math left intact, only the
// background/highlight colors and time scale were pulled out as uniforms.
//
// Perf note: no loops, no texture reads — 4 wave samples per pixel, each
// just two sin()s and a 4-branch gradient lookup. Cheap; render_scale 1.0
// is safe.

uniform float iTime;
uniform vec2 iResolution;

// MQTT-controllable uniforms
uniform float speed;      // Overall speed of the wave motion
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform vec3  color1;     // Background gradient color (dark corner)
uniform vec3  color2;     // Background gradient color (light corner)
uniform vec3  waveColor;  // Tint of the wave ribbon highlights
uniform float intensity;  // Brightness multiplier on the ribbon highlights

in vec2 v_fragCoord;
out vec4 fragColor;

// Sharp-peaked easing curve: flat near 0, then a steep spike close to 1 —
// this is what turns a plain sine offset into a thin bright ribbon edge
// instead of a broad soft band.
float gradient(float p) {
    vec2 pt0 = vec2(0.00, 0.0);
    vec2 pt1 = vec2(0.86, 0.1);
    vec2 pt2 = vec2(0.955, 0.40);
    vec2 pt3 = vec2(0.99, 1.0);
    vec2 pt4 = vec2(1.00, 0.0);
    if (p < pt0.x) return pt0.y;
    if (p < pt1.x) return mix(pt0.y, pt1.y, (p - pt0.x) / (pt1.x - pt0.x));
    if (p < pt2.x) return mix(pt1.y, pt2.y, (p - pt1.x) / (pt2.x - pt1.x));
    if (p < pt3.x) return mix(pt2.y, pt3.y, (p - pt2.x) / (pt3.x - pt2.x));
    if (p < pt4.x) return mix(pt3.y, pt4.y, (p - pt3.x) / (pt4.x - pt3.x));
    return pt4.y;
}

// One ribbon layer: two summed sines (different speed/freq/phase) bend
// where the gradient's spike lands vertically, so the bright line weaves.
float waveN(vec2 uv, float t, vec2 s12, vec2 t12, vec2 f12, vec2 h12) {
    vec2 x12 = sin((t * s12 + t12 + uv.x) * f12) * h12;
    float g = gradient(uv.y / (0.5 + x12.x + x12.y));
    return g * 0.27;
}

float wave1(vec2 uv, float t) {
    return waveN(vec2(uv.x, uv.y - 0.25), t, vec2(0.03, 0.06), vec2(0.00, 0.02), vec2(8.0, 3.7), vec2(0.06, 0.05));
}

float wave2(vec2 uv, float t) {
    return waveN(vec2(uv.x, uv.y - 0.25), t, vec2(0.04, 0.07), vec2(0.16, -0.37), vec2(6.7, 2.89), vec2(0.06, 0.05));
}

float wave3(vec2 uv, float t) {
    return waveN(vec2(uv.x, 0.75 - uv.y), t, vec2(0.035, 0.055), vec2(-0.09, 0.27), vec2(7.4, 2.51), vec2(0.06, 0.05));
}

float wave4(vec2 uv, float t) {
    return waveN(vec2(uv.x, 0.75 - uv.y), t, vec2(0.032, 0.09), vec2(0.08, -0.22), vec2(6.5, 3.89), vec2(0.06, 0.05));
}

void main() {
    vec2 uv = v_fragCoord.xy / iResolution.xy;
    float t = speedPhase;

    float waves = wave1(uv, t) + wave2(uv, t) + wave3(uv, t) + wave4(uv, t);

    float x = uv.x;
    float y = 1.0 - uv.y;
    vec3 bg = mix(color1, color2, clamp((x + y) * 0.55, 0.0, 1.0));
    vec3 col = bg + waveColor * waves * intensity;

    fragColor = vec4(col, 1.0);
}
