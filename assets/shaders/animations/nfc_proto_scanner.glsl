#version 300 es
precision highp float;

// NFC PROTO SCANNER - a protogen detector: a radar sweeps the convention, blips light up where it passes,
// one gets locked by closing brackets, then its dossier comes out of the blip to the middle: hexagon
// photo, nickname, origin, with "PROTOGEN DETECTED" and a MATCH score counting up. Then back to scanning,
// the next protogen. Cycle of scanTime seconds.
// @events - corner pixel B = 1/3 while a protogen is locked and its dossier shown (the scene director
// changes the head's expression then: scenes.nfc_scanner in config.yaml).
// Boop: "BOOP DETECTED" and ping waves (the dossier on screen is not changed).
// Textures built by nfc_board/build_nfc_views.py (local data). Flat HUD look. 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uScan;       // dossiers, 256 x 320 slots, 8 per row (alpha = shape)
uniform sampler2D uScanInfo;   // 1 x 1: count
uniform sampler2D uLabels;     // HUD words / digits, 1024 x 256

uniform vec3  accentColor;     // HUD (baby blue)
uniform vec3  dimColor;        // grid, rings (dark electric blue)
uniform vec3  alertColor;      // lock-on brackets
uniform float scanTime;        // seconds per protogen

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float TAU = 6.2831853;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
vec4 hexCell(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexD(vec2 p) { p = abs(p); return max(p.x, dot(p, vec2(0.5, 0.8660254))); }
float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

// a label from the atlas: rect in atlas pixels (x, y from top, w, h), placed centred at c with height hs
float label(vec2 p, vec2 c, float hs, vec4 r) {
    vec2 q = (p - c) / hs;                          // height 1
    float w = r.z / r.w;
    if (abs(q.x) > w * 0.5 || abs(q.y) > 0.5) return 0.0;
    vec2 a = vec2(r.x + (q.x / w + 0.5) * r.z, r.y + (0.5 - q.y) * r.w);
    return texture(uLabels, vec2(a.x / 1024.0, 1.0 - a.y / 256.0)).a;
}
// one digit (0..9, 10 = %) at c
float digit(vec2 p, vec2 c, float hs, int d) {
    return label(p, c, hs, vec4(float(d) * 48.0 + 2.0, 194.0, 44.0, 60.0));
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float t = iTime;
    float r = length(p);
    float ang = atan(p.y, p.x);
    ivec4 inf = ivec4(texelFetch(uScanInfo, ivec2(0, 0), 0) * 255.0 + 0.5);
    int n = max(inf.r * 256 + inf.g, 1);
    float P = max(scanTime, 8.0);
    float k = floor(t / P);
    float ph = t - k * P;
    float aa = 1.5 / iResolution.y;

    // cycle: 0..4 scan, 4..5 lock, 5..P-1 dossier, P-1..P dossier leaves
    if (v_fragCoord.x < 1.0 && v_fragCoord.y < 1.0) {           // the event pixel (corner, never visible)
        fragColor = vec4(0.0, 0.0, (ph >= 4.0 && ph < P - 1.0) ? 1.0 / 3.0 : 0.0, 1.0);
        return;
    }
    float lockT = ease((ph - 4.0) / 0.9);
    float show = ease((ph - 5.0) / 0.7) * (1.0 - ease((ph - (P - 1.0)) / 0.8));
    // the target blip of this cycle
    float ta = hash21(vec2(k, 1.0)) * TAU;
    float tr = 0.16 + 0.2 * hash21(vec2(k, 2.0));
    vec2 tp = tr * vec2(cos(ta), sin(ta));

    vec3 col = vec3(0.0);
    // ---------------------------------------------------------------- grid + rings
    vec4 hc = hexCell(p * 22.0);
    col += dimColor * 0.5 * smoothstep(0.06, 0.0, abs(hexD(hc.xy) - 0.47)) * smoothstep(0.47, 0.2, r);
    float rings = 0.0;
    for (int i = 1; i <= 4; i++) rings += smoothstep(aa * 1.5, 0.0, abs(r - float(i) * 0.11));
    col += dimColor * rings;
    float cross_ = smoothstep(aa, 0.0, min(abs(p.x), abs(p.y))) * step(r, 0.44);
    col += dimColor * cross_ * 0.7;
    col += accentColor * smoothstep(aa * 1.5, 0.0, abs(r - 0.455));
    // ticks around
    float tick = step(0.7, fract(ang / TAU * 72.0)) * step(0.455, r) * step(r, 0.475);
    col += accentColor * tick * 0.6;

    // ---------------------------------------------------------------- sweep (only while scanning)
    float scanning = 1.0 - ease((ph - 4.0) / 0.5) + ease((ph - (P - 0.6)) / 0.6);
    float sweepA = t * 2.2;
    float da = mod(sweepA - ang, TAU);                       // angle behind the sweep line
    float trail = exp(-da * 2.2) * step(r, 0.45);
    col += accentColor * trail * 0.35 * scanning;
    col += accentColor * smoothstep(0.012, 0.0, da * r) * step(r, 0.45) * scanning;
    // blips: lit when the sweep passes, then fade
    vec2 bc = floor(p * 12.0);
    float hb = hash21(bc + k * 3.1);
    if (hb > 0.86 && r < 0.43) {
        vec2 bp = (bc + 0.25 + 0.5 * vec2(hash21(bc + 1.0), hash21(bc + 2.0))) / 12.0;
        float bda = mod(sweepA - atan(bp.y, bp.x), TAU);
        float glow = exp(-bda * 1.2) * scanning;
        col += accentColor * smoothstep(0.012, 0.0, length(p - bp)) * glow;
    }
    // the target blip
    float tb = smoothstep(0.016, 0.0, length(p - tp)) * (0.6 + 0.4 * sin(t * 12.0)) * (1.0 - show);
    col += alertColor * tb * step(2.0, ph);

    // ---------------------------------------------------------------- lock-on brackets
    if (ph > 3.8 && show < 0.99) {
        float s = mix(0.2, 0.045, lockT);
        vec2 q = abs(p - tp) - s;
        float br = (step(abs(q.x), 0.002) * step(-0.0, q.y + 0.025) * step(q.y, 0.0) +
                    step(abs(q.y), 0.002) * step(-0.0, q.x + 0.025) * step(q.x, 0.0));
        col = mix(col, alertColor, clamp(br, 0.0, 1.0) * (1.0 - show) * step(0.5, fract(t * 6.0) + lockT));
        // ping ring at lock
        col += alertColor * smoothstep(0.004, 0.0, abs(length(p - tp) - lockT * 0.12)) * (1.0 - lockT);
    }

    // ---------------------------------------------------------------- dossier
    if (show > 0.0) {
        int who = int(mod(k * 7.0 + floor(hash21(vec2(k, 9.0)) * 3.0), float(n)));
        vec2 c = mix(tp, vec2(0.0, 0.04), show);
        float sc = mix(0.1, 1.0, show);
        vec2 half_ = vec2(0.2, 0.25) * sc;
        vec2 q = (p - c) / half_ * 0.5 + 0.5;
        if (q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
            float rows = float(textureSize(uScan, 0).y) / 320.0;
            float tc = float(who % 8), trw = float(who / 8);
            vec4 d = texture(uScan, vec2((tc + q.x) / 8.0, 1.0 - (trw + 1.0 - q.y) / rows));
            // text (white) takes the HUD colour, the photo keeps its colours
            float isText = step(q.y, 0.25);
            vec3 dc = mix(d.rgb, accentColor * (0.6 + 0.6 * d.r), isText);
            col = mix(col * 0.25, dc, d.a * show) + col * 0.25 * (1.0 - d.a);
        }
        // hexagon frame around the photo
        // (photo hexagon: centre 116 px from the top of the 320 px tile, circumradius 108 px, pointy top)
        vec2 hq = (p - c - vec2(0.0, 0.069 * sc)) / (0.169 * sc) * 0.57735;
        float hf = hexD(hq);
        col += accentColor * smoothstep(0.02, 0.0, abs(hf - 0.5)) * show;
        // labels
        float lb = label(p, vec2(0.0, 0.36), 0.05, vec4(4.0, 64.0, 456.0, 64.0)) * show;   // PROTOGEN DETECTED
        col = mix(col, alertColor, lb * step(0.3, fract(t * 2.0) + step(6.5, ph)));
        float match = 87.0 + floor(hash21(vec2(k, 4.0)) * 13.0);                             // 87..99 %
        float shown = floor(match * ease((ph - 5.3) / 1.2));
        int d1 = int(shown / 10.0), d0 = int(mod(shown, 10.0));
        float m = label(p, vec2(-0.052, -0.3), 0.042, vec4(556.0, 194.0, 140.0, 60.0));    // MATCH
        m = max(m, digit(p, vec2(0.03, -0.3), 0.042, d1));
        m = max(m, digit(p, vec2(0.053, -0.3), 0.042, d0));
        m = max(m, digit(p, vec2(0.078, -0.3), 0.042, 10));
        col = mix(col, accentColor, m * show);
    } else {
        float s = label(p, vec2(0.0, -0.3), 0.04, vec4(4.0, 0.0, 300.0, 64.0)) * step(0.4, fract(t * 1.5));  // SCANNING...
        col = mix(col, accentColor, s);
    }

    // ---------------------------------------------------------------- boop: ping waves + BOOP DETECTED
    float bt = iBoopTime;
    if (bt >= 0.0 && bt < 3.0) {
        for (int i = 0; i < 3; i++) {
            float rr = (bt - float(i) * 0.25) * 0.35;
            col += alertColor * smoothstep(0.006, 0.0, abs(r - rr)) * (1.0 - bt / 3.0) * step(0.0, rr);
        }
        float b = label(p, vec2(0.0, 0.42), 0.04, vec4(4.0, 128.0, 350.0, 64.0));
        col = mix(col, alertColor, b * step(0.35, fract(bt * 3.0)) * (1.0 - smoothstep(2.4, 3.0, bt)));
    }
    col *= 1.0 - 0.3 * smoothstep(0.4, 0.5, r);
    fragColor = vec4(col, 1.0);
}
