#version 300 es
precision highp float;

// HEX ORIGAMI - a hexagon made of small triangles that flip over like folded paper to rearrange into
// other figures: full hexagon -> hexagram star -> isometric cube (the hexagon that is also a cube) ->
// ring -> pinwheel -> concentric layers -> ... Each change ripples across the triangles (from the centre,
// or sweeping around), each triangle turning over on itself and showing its new colour.
// Boop: everything folds into a heart, then goes back to the cycle.
// Flat colours only (white / baby blue / dark electric blue), no bevel, no shadow.
// Proposal for ProtoMiggy (proto / hexagon theme), 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;

uniform vec3  hexColor;      // main colour (white)
uniform vec3  accentColor;   // second colour (baby blue)
uniform vec3  dimColor;      // third colour (dark electric blue)
uniform vec3  heartColor;    // the boop heart
uniform float size;          // hexagon radius (screen radius = 0.5)
uniform float rotSpeed;      // rotation, turns per second
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float holdTime;      // seconds each figure stays

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float S3 = 1.7320508;
const float NR = 5.0;           // triangles from the centre to a corner

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float gA;                       // current rotation of the hexagon (the heart stays upright)

// equilateral triangle of side 2r, centred on its centroid, pointing up (iq)
float sdTri(vec2 p, float r) {
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
}
// hexagon "radius" with corners at 0, 60, 120... degrees (as the triangle lattice gives)
float hexR(vec2 c) { c = abs(c); return max(c.y / (S3 * 0.5), c.x + c.y / S3); }

float sdHeart(vec2 p) {
    p.x = abs(p.x);
    if (p.y + p.x > 1.0) return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    return sqrt(min(dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0)), dot(p - 0.5 * max(p.x + p.y, 0.0), p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}

// the heart, upright whatever the rotation, in triangle units (< 0 inside)
float heartD(vec2 c) {
    vec2 cs = rot(gA) * c;
    const float sc = NR * 1.02;
    return sdHeart(cs / sc + vec2(0.0, 0.56)) * sc;
}

// colour index of a triangle (centroid c, in triangle units) for figure f: 0 empty, 1 main, 2 accent, 3 dim, 4 heart
int figure(int f, vec2 c) {
    // heart: every triangle that touches it (its border ones are cut along the heart's real outline)
    if (f == 6) return heartD(c) < 0.5 ? 4 : 0;
    float h = hexR(c);
    if (h > NR) return 0;
    float a = atan(c.y, c.x);                                  // -pi..pi
    float deg = degrees(a < 0.0 ? a + 2.0 * PI : a);
    if (f == 0) return 1;                                      // full hexagon
    if (f == 1) {                                              // hexagram: two big triangles
        float up = sdTri(c, NR * 0.8660254 * 1.0);
        float dn = sdTri(vec2(c.x, -c.y), NR * 0.8660254 * 1.0);
        if (up < 0.0 && dn < 0.0) return 2;
        if (up < 0.0 || dn < 0.0) return 1;
        return 0;
    }
    if (f == 2) {                                              // isometric cube: 3 rhombi, 3 flat tones
        if (deg < 60.0 || deg >= 300.0) return 3;
        if (deg < 180.0) return 1;
        return 2;
    }
    if (f == 3) {                                              // ring + core
        if (h > NR - 1.7) return 1;
        if (h < 1.2) return 2;
        return 0;
    }
    if (f == 4) {                                              // pinwheel: alternate sectors
        int s = int(floor(deg / 60.0));
        return (s % 2 == 0) ? 1 : 2;
    }
    if (f == 5) {                                              // concentric layers
        int l = int(floor(h * 0.999));
        return (l % 2 == 0) ? 1 : 3;
    }
    return 0;
}


vec3 colorOf(int k) {
    if (k == 1) return hexColor;
    if (k == 2) return accentColor;
    if (k == 3) return dimColor;
    if (k == 4) return heartColor;
    return vec3(0.0);
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    gA = rotSpeedPhase * 2.0 * PI;
    p = rot(-gA) * p;
    float side = size / NR;                           // triangle side length
    vec2 q = p / side;                                // triangle units
    float aa = 1.2 / iResolution.y / side;

    // triangular lattice: skewed coordinates
    float u = q.x - q.y / S3;
    float v = 2.0 * q.y / S3;
    vec2 cell = floor(vec2(u, v));
    vec2 f = fract(vec2(u, v));
    bool up = f.x + f.y < 1.0;
    vec2 cuv = cell + (up ? vec2(1.0 / 3.0) : vec2(2.0 / 3.0));
    vec2 cen = vec2(cuv.x + cuv.y * 0.5, cuv.y * S3 * 0.5);   // centroid
    vec2 lp = q - cen;
    if (!up) lp.y = -lp.y;                                     // down triangles: mirror to point up

    // which figure, which step of the change
    float hold = max(holdTime, 0.5);
    float cyc = hold + 1.6;                                    // hold + change
    float tt = iTime / cyc;
    int k = int(floor(tt));
    float ph = fract(tt) * cyc;                                // seconds into this cycle
    int fa = k % 6, fb = (k + 1) % 6;
    // change: each triangle turns over at its own moment (ripple from the centre, or sweep around)
    float delay;
    if (k % 2 == 0) delay = hexR(cen) / NR * 0.9;
    else delay = (atan(cen.y, cen.x) / (2.0 * PI) + 0.5) * 0.9;
    delay += hash21(cell + (up ? 0.3 : 0.7)) * 0.15;
    float s = clamp((ph - hold - delay) / 0.45, 0.0, 1.0);

    // boop: whatever is shown folds into the heart, then back
    float bt = iBoopTime;
    if (bt >= 0.0 && bt < 5.0) {
        int shown = s < 0.5 ? fa : fb;
        float din = hexR(cen) / NR * 0.5 + hash21(cell) * 0.1;
        if (bt < 3.5) { fa = shown; fb = 6; s = clamp((bt - din) / 0.4, 0.0, 1.0); }
        else { fa = 6; fb = shown; s = clamp((bt - 3.5 - din) / 0.4, 0.0, 1.0); }
    }

    int ka = figure(fa, cen);
    int kb = figure(fb, cen);
    // turning over: squash across a flip axis (changes with each cycle), colour swaps at mid-turn
    float ang = float(k % 3) * PI / 3.0 + PI * 0.5;
    vec2 ax = vec2(cos(ang), sin(ang));
    float w = abs(cos(s * PI));
    vec2 sp = lp - ax * dot(lp, ax) * (1.0 - 1.0 / max(w, 0.02));     // stretch the pixel = squash the triangle
    if (ka == kb) { sp = lp; }                                         // no change: no flip
    int kk = s < 0.5 ? ka : kb;

    float gap = 0.045;
    float d = sdTri(sp, 0.5) + gap;
    float inside = smoothstep(aa, -aa, d);
    if (kk == 4) inside *= smoothstep(aa, -aa, heartD(q) + gap * 0.5);   // cut along the heart
    vec3 col = colorOf(kk) * inside;
    // the back of a turning triangle is a little darker (paper), only while it is edge-on
    col *= (kk != 0 && ka != kb) ? mix(1.0, 0.85, 1.0 - w) : 1.0;

    fragColor = vec4(col, 1.0);
}
