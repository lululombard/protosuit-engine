#version 300 es
precision highp float;

// NOIR - Paw Prints (was "Fingerprint", 2026-11-30, furry event edition)
// Evidence on the desk: a trail of inked paw prints walks across old paper, stamped one after the
// other, under the warm pool of a desk lamp. A magnifying glass follows the trail (bigger and sharper
// inside the lens) and the detective's red pen circles two of the prints. Every other trail is a cat
// (round toes, no claws) instead of a canine (claw marks in front of the toes). The trail fades and a
// new one starts, crossing the page in another direction.
// Same uniforms as before.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;

uniform vec3  paperColor;      // old paper
uniform vec3  inkColor;        // ink of the prints
uniform vec3  markColor;       // the detective's red pen
uniform float lensSize;        // radius of the magnifying glass
uniform float zoom;            // magnification
uniform float grain;           // film grain

in vec2 v_fragCoord;
out vec4 fragColor;

const int   NP = 8;            // prints per trail
const float STEP = 1.45;       // seconds between two prints
const float CYCLE = 17.0;      // seconds per trail
const float PSIZE = 0.056;     // paw size (half height)

float hash11(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float sdEll(vec2 p, vec2 r) { return (length(p / r) - 1.0) * min(r.x, r.y); }
float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}

// one paw in its own frame (toes towards +y, about -1..1), < 0 inside
float paw(vec2 q, float cat) {
    // main pad: lobes melted together
    float d = length(q - vec2(0.0, -0.22)) - 0.36;
    d = smin(d, length(q - vec2(-0.27, -0.42)) - 0.25, 0.12);
    d = smin(d, length(q - vec2(0.27, -0.42)) - 0.25, 0.12);
    d = smin(d, length(q - vec2(0.0, -0.5)) - 0.24, 0.10);
    // four toes on an arc (a cat's are rounder and closer)
    vec2 tr = mix(vec2(0.15, 0.2), vec2(0.15, 0.165), cat);
    float spread = mix(1.0, 0.9, cat);
    vec2 t1 = vec2(-0.47, 0.25) * spread, t2 = vec2(-0.17, 0.56) * spread;
    vec2 m = vec2(-1.0, 1.0);
    d = min(d, sdEll(q - t1, tr));
    d = min(d, sdEll(q - t2, tr));
    d = min(d, sdEll(q - t2 * m, tr));
    d = min(d, sdEll(q - t1 * m, tr));
    // claws of a canine: little marks in front of the toes
    if (cat < 0.5) {
        d = min(d, sdSeg(q, t1 + vec2(-0.08, 0.27), t1 + vec2(-0.12, 0.36)) - 0.04);
        d = min(d, sdSeg(q, t2 + vec2(-0.02, 0.29), t2 + vec2(-0.03, 0.39)) - 0.04);
        d = min(d, sdSeg(q, t2 * m + vec2(0.02, 0.29), t2 * m + vec2(0.03, 0.39)) - 0.04);
        d = min(d, sdSeg(q, t1 * m + vec2(0.08, 0.27), t1 * m + vec2(0.12, 0.36)) - 0.04);
    }
    return d;
}

// the trail of a cycle: start point, walking direction
void trail(float cyc, out vec2 S, out vec2 dir) {
    float ang = hash11(cyc * 7.3 + 1.0) * 6.2831853;
    dir = vec2(cos(ang), sin(ang));
    S = -dir * 0.4 + vec2(-dir.y, dir.x) * (hash11(cyc * 3.1 + 2.0) - 0.5) * 0.12;
}
vec2 printPos(vec2 S, vec2 dir, float i, float cyc) {
    vec2 n = vec2(-dir.y, dir.x);
    float side = mod(i, 2.0) < 0.5 ? -1.0 : 1.0;
    float bend = sin(i * 0.7 + cyc) * 0.025;                  // the walk is not a ruler line
    return S + dir * (i * 0.115) + n * (side * 0.048 + bend);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float cyc = floor(t / CYCLE);
    float ph = t - cyc * CYCLE;
    float cat = mod(cyc, 2.0);
    vec2 S, dir;
    trail(cyc, S, dir);
    vec2 nrm = vec2(-dir.y, dir.x);
    float fadeAll = 1.0 - smoothstep(CYCLE - 2.5, CYCLE - 0.6, ph);

    // the magnifying glass follows the newest print, drifts back to the middle between trails
    float sAlong = clamp((ph - 1.0) / STEP, 0.0, float(NP - 1)) * 0.115;
    vec2 onTrail = S + dir * sAlong + nrm * 0.03 * sin(t * 0.6);
    vec2 idle = vec2(0.1 * sin(t * 0.23), 0.08 * sin(t * 0.31 + 1.0));
    float follow = smoothstep(0.5, 2.5, ph) * (1.0 - smoothstep(CYCLE - 3.5, CYCLE - 1.0, ph));
    vec2 L = mix(idle, onTrail, follow);
    float lr = lensSize;
    float dl = length(uv - L);
    float inLens = smoothstep(lr, lr - 0.004, dl);
    vec2 pp = mix(uv, L + (uv - L) / zoom, step(dl, lr));

    // paper
    vec3 paper = paperColor * (0.82 + 0.18 * vnoise(uv * 70.0)) * (0.9 + 0.1 * vnoise(uv * 4.0 + 2.0));
    vec3 col = paper;

    // the prints (print space pp, so they grow under the lens)
    float ink = 0.0;
    float pressure = vnoise(pp * 9.0 + cyc * 3.0);                       // uneven stamp
    float speck = smoothstep(0.25, 0.45, vnoise(pp * 140.0));            // paper showing through
    float edgeN = (vnoise(pp * 60.0) - 0.5) * 0.12;
    for (int i = 0; i < NP; i++) {
        float fi = float(i);
        vec2 P = printPos(S, dir, fi, cyc);
        if (length(pp - P) > PSIZE * 1.6) continue;
        float stamped = ph - (0.8 + fi * STEP);
        if (stamped < 0.0) continue;
        float side = mod(fi, 2.0) < 0.5 ? -1.0 : 1.0;
        float rot = side * 0.12 + (hash11(fi + cyc * 13.0) - 0.5) * 0.12; // feet point a bit outwards
        vec2 fd = vec2(cos(rot) * dir.x - sin(rot) * dir.y, sin(rot) * dir.x + cos(rot) * dir.y);
        vec2 d = (pp - P) / PSIZE;
        vec2 q = vec2(dot(d, vec2(fd.y, -fd.x)), dot(d, fd));
        float pd = paw(q, cat) + edgeN;
        float k = smoothstep(0.04, -0.04, pd) * (0.55 + 0.45 * speck);
        k *= 0.6 + 0.4 * pressure;
        // stamped: a quick press, the ink a bit wetter (darker) for a moment
        ink = max(ink, k * smoothstep(0.0, 0.12, stamped) * (1.0 + 0.25 * exp(-stamped * 1.5)));
    }
    ink *= fadeAll * mix(0.75, 1.0, inLens);
    col = mix(col, inkColor, clamp(ink, 0.0, 1.0));

    // the detective's red circles around two prints, drawn by hand once the print is there
    for (int j = 0; j < 2; j++) {
        float fi = j == 0 ? 2.0 : 5.0;
        vec2 P = printPos(S, dir, fi, cyc);
        float drawn = clamp((ph - (0.8 + fi * STEP) - 1.2) / 0.9, 0.0, 1.0);
        if (drawn <= 0.0) continue;
        vec2 d = pp - P;
        float a = atan(d.y, d.x);
        float wob = 0.084 + 0.006 * sin(a * 3.0 + fi) + 0.003 * sin(a * 7.0 + cyc);
        float ring = smoothstep(0.0035, 0.001, abs(length(d) - wob));
        float along = fract((a + 3.14159265) / 6.2831853 - 0.2 * fi);
        ring *= step(along, drawn * 1.08);                              // the pen goes round
        col = mix(col, markColor, ring * 0.85 * fadeAll * (0.45 + 0.55 * inLens));
    }

    // lens: inner vignette, glass highlight, metal rim; its shadow on the paper; the handle
    col *= 1.0 - 0.22 * smoothstep(lr * 0.65, lr, dl) * inLens;
    col += vec3(0.3) * smoothstep(lr * 0.35, 0.0, length(uv - L - vec2(-0.4, 0.4) * lr)) * inLens;
    col *= 1.0 - 0.3 * smoothstep(lr + 0.05, lr, length(uv - L - vec2(0.025, -0.025))) * (1.0 - inLens);
    vec2 hdir = normalize(vec2(0.75, -0.65));
    float handle = sdSeg(uv, L + hdir * (lr + 0.01), L + hdir * (lr + 0.22)) - 0.017;
    col *= 1.0 - 0.3 * smoothstep(0.03, 0.0, sdSeg(uv - vec2(-0.02, 0.02), L + hdir * (lr + 0.01), L + hdir * (lr + 0.22)) - 0.017);
    col = mix(col, vec3(0.06, 0.04, 0.03) * (0.8 + 0.4 * vnoise(uv * 40.0)), smoothstep(0.002, -0.002, handle));
    float rim = abs(dl - lr - 0.004) - 0.007;
    vec3 metal = vec3(0.6, 0.55, 0.45) * (0.7 + 0.3 * dot(normalize(uv - L + 1e-4), vec2(-0.7, 0.7)));
    col = mix(col, metal, smoothstep(0.002, -0.002, rim));

    // desk lamp pool of light, film grain
    col *= 0.45 + 0.55 * smoothstep(0.65, 0.0, length(uv - vec2(-0.08, 0.12)));
    col += (hash21(v_fragCoord + fract(t * 59.0) * 71.0) - 0.5) * grain * 0.07;

    fragColor = vec4(max(col, 0.0), 1.0);
}
