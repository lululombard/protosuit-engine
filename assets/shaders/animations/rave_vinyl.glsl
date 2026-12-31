#version 300 es
precision highp float;

// RAVE - Vinyl
// The round screen is a record on a turntable: grooves with their anisotropic sheen, a hex label
// turning with the record, the live waveform printed around the label, and the platter's strobe
// dots lit by the spectrum (one dot per band, low to high around the platter). A tone arm rests on
// the record. Proposal for ProtoMiggy (rave theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio: row 0 = spectrum (log scale), row 1 = waveform

uniform vec3  labelColor;      // record label
uniform vec3  glowColor;       // waveform + strobe dots
uniform float rpm;             // 33.3 or 45, or anything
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
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float r = length(uv);
    float a = atan(uv.y, uv.x);
    float rot = t * rpm / 60.0 * TAU;
    float ar = a + rot;                               // angle in record space (record turns clockwise)

    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    bass = bass / 8.0 * audioReact;

    vec3 col;
    const float R = 0.415;
    if (r > R) {
        // platter: brushed metal with a ring of strobe dots lit by the spectrum
        col = vec3(0.1, 0.105, 0.115) * (0.75 + 0.25 * cos(a * 2.0 - 0.6));
        float n = 64.0;
        float seg = (a / TAU + 0.5) * n;
        float sid = floor(seg);
        float f = texelFetch(iChannel0, ivec2(int(sid / n * 380.0) + 4, 0), 0).x * audioReact;
        vec2 dp = vec2((fract(seg) - 0.5) * TAU * 0.455 / n, r - 0.455);
        float dotm = smoothstep(0.0085, 0.006, length(dp));
        col = mix(col, glowColor * (0.12 + 1.8 * f) + vec3(0.03), dotm);
        col += glowColor * f * exp(-length(dp) * 90.0) * 0.6;
        col *= smoothstep(R, R + 0.004, r);
    } else {
        // vinyl: fine grooves, darker gaps between tracks, sheen from two lights
        float groove = 0.5 + 0.5 * sin(r * 1500.0);
        float gap = smoothstep(0.004, 0.0, abs(fract(r * 14.0) - 0.5) - 0.47);
        col = vec3(0.02) + vec3(0.03) * groove * (1.0 - 0.7 * gap);
        float sheen = pow(abs(cos(a - 0.8)), 24.0) + 0.5 * pow(abs(cos(a + 2.1)), 50.0);
        col += vec3(0.22, 0.24, 0.27) * sheen * (0.35 + 0.65 * groove) * smoothstep(0.2, 0.24, r) * (1.0 - 0.6 * gap);

        // live waveform printed around the label, turning with the record
        int wi = int(fract(ar / TAU) * 511.0);
        float w = texelFetch(iChannel0, ivec2(wi, 1), 0).x - 0.5;
        float rw = 0.19 + w * 0.06 * audioReact;
        col += glowColor * (exp(-abs(r - rw) * 450.0) * 0.9 + exp(-abs(r - rw) * 60.0) * 0.12) * (0.6 + bass);

        // label with a turning hex pattern, centre hole and spindle
        if (r < 0.15) {
            float ca = cos(rot), sa = sin(rot);
            vec2 q = mat2(ca, sa, -sa, ca) * uv;
            vec4 hx = hexCoords(q * 32.0);
            float e = 0.5 - hexDist(hx.xy);
            col = labelColor * (0.75 + 0.25 * smoothstep(0.0, 0.08, e));
            float big = abs(hexDist(q / 0.07) - 0.5) * 0.07;
            col = mix(col, vec3(1.0), smoothstep(0.0025, 0.0, big) * 0.85);
            col *= 1.0 - 0.35 * smoothstep(0.13, 0.15, r);
            col = mix(col, vec3(0.75), smoothstep(0.0075, 0.006, r));
            col = mix(col, vec3(0.0), smoothstep(0.0045, 0.003, r));
        }
    }

    // tone arm resting on the record (with a soft shadow)
    vec2 pivot = vec2(0.36, 0.33);
    vec2 tip = vec2(0.16, -0.04);
    float armS = sdSeg(uv - vec2(0.01, -0.012), pivot, tip) - 0.008;
    col *= 1.0 - 0.5 * smoothstep(0.02, 0.0, armS);
    float arm = sdSeg(uv, pivot, tip) - 0.0055;
    vec2 hsDir = normalize(tip - pivot);
    float head = length(max(abs(mat2(hsDir.x, -hsDir.y, hsDir.y, hsDir.x) * (uv - tip)) - vec2(0.022, 0.011), 0.0)) - 0.003;
    float pv = length(uv - pivot) - 0.035;
    float m = min(min(arm, head), pv);
    vec3 metal = vec3(0.55, 0.57, 0.6) * (0.75 + 0.25 * dot(normalize(uv - pivot + 1e-4), vec2(-0.6, 0.8)));
    col = mix(col, metal, smoothstep(0.002, -0.002, m));

    col *= smoothstep(0.5, 0.49, r);
    fragColor = vec4(col, 1.0);
}
