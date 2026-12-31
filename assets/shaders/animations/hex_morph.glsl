#version 300 es
precision highp float;

// HEX MORPH — the protogen's hexagon turns into the symbol of its current expression (2026-11-30)
// The face chosen on the Teensy (button or web) drives the shape; a boop turns it into a heart for a
// moment. Shapes are signed distance fields blended into each other, so the object really flows
// from one form to the next: it swells a little mid-way (the pieces stay joined like a drop), a damped
// spring makes it overshoot the final form and settle, with a squash & stretch, and a soft ring pops
// out when a change starts. Flat, self-glowing.
//   DEFAULT hexagon (turning) | ANGRY ! | DOUBT ? | FROWN / SAD tear | STANK + audio modes note
//   CROSS / XEYES X | HEART heart | SMUG sparkle
// Boop: rainbow bands flow out of the symbol for a moment; on the plain hexagon (DEFAULT) it also turns into
// a heart, every other expression keeps its symbol.
// rainbow = 1: rainbow bands flow out of whatever symbol is shown (merged from Rainbow Hex, 2026-11-30), so
// the presets "Hexagone" / "Hexagone arc-en-ciel" / each expression are one shader and morph into each other.
// Needs the renderer uniforms iFace / iFacePrev / iFaceTime / iBoopTime.

uniform float iTime;
uniform vec2 iResolution;
uniform float iFace;            // current face (Teensy menu index)
uniform float iFacePrev;        // the face before
uniform float iFaceTime;        // s since the face changed
uniform float iBoopTime;        // s since the last boop started (-1 = never)

uniform vec3  hexColor;         // colour of the hexagon (and of every shape when shapeColors = 0)
uniform float shapeColors;      // 1 = each symbol has its own colour (below), 0 = all in hexColor
uniform vec3  colHeart;         // the symbols' own colours (options, so a preset can match the head / strips)
uniform vec3  colBang;          // !
uniform vec3  colQuestion;      // ?
uniform vec3  colTear;
uniform vec3  colNote;
uniform vec3  colX;
uniform vec3  colSparkle;
uniform float size;             // size of the symbol
uniform float rotSpeed;         // hexagon rotation (turns per second)
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float springiness;      // 0 = no overshoot, 1 = default bounce, 2 = very jelly
uniform float glowAmount;
uniform float rainbow;          // 0 = off, 1 = rainbow bands flowing out of the symbol (the old Rainbow Hex)
uniform float rainbowSpread;    // how far the bands reach (0.6 = the whole screen)
uniform float rainbowSpeed;     // band flow (negative = outwards)
uniform float rainbowSpeedPhase;     // ∫ rainbowSpeed dt, summed by the renderer (replaces iTime * rainbowSpeed: a change of rainbowSpeed never jumps)
uniform float boopRainbow;      // 1 = a boop brings the rainbow bands (0 = not)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265359;
const float TAU = 6.28318530718;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
float sdHeart(vec2 p) {
    p.x = abs(p.x);
    if (p.y + p.x > 1.0) return sqrt(dot(p - vec2(0.25, 0.75), p - vec2(0.25, 0.75))) - sqrt(2.0) / 4.0;
    return sqrt(min(dot(p - vec2(0.0, 1.0), p - vec2(0.0, 1.0)),
                    dot(p - 0.5 * max(p.x + p.y, 0.0), p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
// capsule from a (radius ra) to b (radius rb) - iq's uneven capsule, generalised to any direction
float sdTaper(vec2 p, vec2 a, vec2 b, float ra, float rb) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h) - mix(ra, rb, h);
}
float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float sdStar(vec2 p, float r, float n, float m) {
    float an = PI / n, en = PI / m;
    vec2 acs = vec2(cos(an), sin(an)), ecs = vec2(cos(en), sin(en));
    float bn = mod(atan(p.x, p.y), 2.0 * an) - an;
    p = length(p) * vec2(cos(bn), abs(sin(bn)));
    p -= r * acs;
    p += ecs * clamp(-dot(p, ecs), 0.0, r * acs.y / ecs.y);
    return length(p) * sign(p.x);
}

float smin(float a, float b, float k) {
    float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
    return mix(b, a, h) - k * h * (1.0 - h);
}
float sdEllipse(vec2 p, vec2 ab) {           // good approximation (iq)
    float k0 = length(p / ab);
    float k1 = length(p / (ab * ab));
    return k0 * (k0 - 1.0) / max(k1, 1e-5);
}
float dot2(vec2 v) { return dot(v, v); }
vec3 hsv2rgb(float h, float s, float v) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(vec3(h) + K.xyz) * 6.0 - K.www);
    return v * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), s);
}
// exact distance to a quadratic Bezier curve (iq)
float sdBezier(vec2 pos, vec2 A, vec2 B, vec2 C) {
    vec2 a = B - A, b = A - 2.0 * B + C, c = a * 2.0, d = A - pos;
    float kk = 1.0 / dot(b, b);
    float kx = kk * dot(a, b);
    float ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0;
    float kz = kk * dot(d, a);
    float pp = ky - kx * kx, q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
    float h = q * q + 4.0 * pp * pp * pp;
    float res;
    if (h >= 0.0) {
        h = sqrt(h);
        vec2 x = (vec2(h, -h) - q) / 2.0;
        vec2 uv = sign(x) * pow(abs(x), vec2(1.0 / 3.0));
        float t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
        res = dot2(d + (c + b * t) * t);
    } else {
        float z = sqrt(-pp);
        float v = acos(q / (pp * z * 2.0)) / 3.0;
        float m = cos(v), n = sin(v) * 1.732050808;
        vec3 t = clamp(vec3(m + m, -n - m, n - m) * z - kx, 0.0, 1.0);
        res = min(dot2(d + (c + b * t.x) * t.x), dot2(d + (c + b * t.y) * t.y));
    }
    return sqrt(res);
}
// teardrop: half-width w(y)^2 = (1 - y^2) * ((1 - y) / 2)^1.3 for y in [-1, 1]: a circular bottom (same curvature
// as a circle at y = -1) and a fine tip with slightly hollow sides at y = 1; turned into a distance with its gradient
float sdTear(vec2 p) {
    vec2 sc = vec2(0.62, 0.95);                              // width, half-height
    vec2 q = p / sc;
    float y = clamp(q.y, -1.0, 1.0);
    float u = max((1.0 - y) * 0.5, 1e-4);
    float w2 = (1.0 - y * y) * pow(u, 1.3);
    float dw2 = -2.0 * y * pow(u, 1.3) - 0.65 * (1.0 - y * y) * pow(u, 0.3);   // d(w^2)/dy
    float f = q.x * q.x - w2;
    vec2 g = vec2(2.0 * q.x, -dw2) / sc;                     // gradient in p units
    float d = f / max(length(g), 1e-3);                      // accurate near the outline (and inside)
    if (f > 0.0)                                             // outside: horizontal distance to the outline (exact at
        d = min((abs(q.x) - sqrt(max(w2, 0.0))) * sc.x, 2.0 * d);   // both ends, no glow band), capped near the bottom
    // beyond the tip / below the bottom: true distance to that end point (no glow streaks)
    if (q.y > 1.0)  d = length(p - vec2(0.0, sc.y));
    if (q.y < -1.0) d = length(p + vec2(0.0, sc.y));
    return d;
}

// ---------------------------------------------------------------- the shapes (unit: symbol radius ~1)
float shapeSDF(int id, vec2 p) {
    if (id == 0) return sdHexagon(rot(rotSpeedPhase * TAU) * p, 0.8);                  // hexagon
    if (id == 1) return sdHeart(p / 1.5 + vec2(0.0, 0.52)) * 1.5;                        // heart
    if (id == 2) {                                                                        // !
        float bar = sdTaper(p, vec2(0.0, 0.88), vec2(0.0, -0.12), 0.2, 0.11);
        return min(bar, length(p - vec2(0.0, -0.62)) - 0.17);
    }
    if (id == 3) {                                                                        // ?
        vec2 q = p - vec2(0.0, 0.4);
        float arc = abs(length(q) - 0.36) - 0.13;
        arc = max(arc, -max(q.x, q.y));                      // remove the lower-left quarter: arc from the left, over, down to the middle
        float stem = sdTaper(p, vec2(0.0, 0.04), vec2(0.0, -0.24), 0.13, 0.12);
        return min(min(arc, stem), length(p - vec2(0.0, -0.62)) - 0.17);
    }
    if (id == 4) return sdTear(p - vec2(0.0, -0.05));                                     // tear: one smooth curve
    if (id == 5) {                                                                        // note: one smooth piece
        float head = sdEllipse(rot(0.42) * (p - vec2(-0.2, -0.56)), vec2(0.33, 0.235));
        float stem = sdBox(p - vec2(0.085, 0.16), vec2(0.06, 0.7));
        float flag = sdBezier(p, vec2(0.085, 0.84), vec2(0.5, 0.62), vec2(0.4, 0.2)) - 0.075;
        return smin(smin(head, stem, 0.06), flag, 0.07);
    }
    if (id == 6) {                                                                        // X
        float a = sdBox(rot(0.785398) * p, vec2(0.9, 0.17)) - 0.04;
        float b = sdBox(rot(-0.785398) * p, vec2(0.9, 0.17)) - 0.04;
        return min(a, b);
    }
    return sdStar(p, 0.95, 4.0, 3.0);                                                     // sparkle
}
vec3 shapeColor(int id) {
    if (shapeColors < 0.5) return hexColor;
    if (id == 0) return hexColor;
    if (id == 1) return colHeart;
    if (id == 2) return colBang;
    if (id == 3) return colQuestion;
    if (id == 4) return colTear;
    if (id == 5) return colNote;
    if (id == 6) return colX;
    return colSparkle;
}
int faceToShape(float f) {
    int i = int(f + 0.5);
    if (i == 1) return 2;                          // ANGRY  -> !
    if (i == 2) return 3;                          // DOUBT  -> ?
    if (i == 3 || i == 5) return 4;                // FROWN, SAD -> tear
    if (i == 4 || i == 6 || i == 7 || i == 9) return 5;   // STANK, audio -> note
    if (i == 8 || i == 12) return 6;               // CROSS, XEYES -> X
    if (i == 10) return 1;                         // HEART  -> heart
    if (i == 11) return 7;                         // SMUG   -> sparkle
    return 0;                                      // DEFAULT -> hexagon
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float aa = 1.5 / min(res.x, res.y);

    // ---- which morph is playing: face change, or the boop's heart (there and back)
    int cur = faceToShape(iFace);
    int A = faceToShape(iFacePrev), B = cur;
    float x = iFaceTime;
    float bt = iBoopTime;
    bool booping = bt >= 0.0 && bt < 4.0 && iFaceTime > bt;   // a boop more recent than the last face change
    if (booping && cur == 0) {                             // only the plain hexagon turns into a heart
        if (bt < 2.5) { A = cur; B = 1; x = bt; }
        else          { A = 1; B = cur; x = bt - 2.5; }
    }

    // damped spring: 0 -> 1 with an overshoot that settles (springiness 0 = plain ease)
    float sp = clamp(springiness, 0.0, 2.0);
    float zeta = mix(1.0, 0.28, min(sp, 1.0)) / (1.0 + 0.4 * max(sp - 1.0, 0.0));
    float w0 = 13.0;
    float wd = w0 * sqrt(max(1.0 - zeta * zeta, 0.02));
    float k = 1.0 - exp(-zeta * w0 * x) * (cos(wd * x) + zeta * w0 / wd * sin(wd * x));
    bool moving = x < 1.6 && A != B;

    // squash & stretch while it moves, and a swell mid-way that keeps the pieces joined
    float wob = moving ? exp(-4.0 * x) * sin(14.0 * x) * sp : 0.0;            // none at springiness 0
    vec2 p = uv / size;
    p /= vec2(1.0 + 0.13 * wob, 1.0 - 0.13 * wob);
    float swell = moving ? 0.07 * exp(-pow((x - 0.12) / 0.1, 2.0)) : 0.0;

    float dB = shapeSDF(B, p);
    float d = moving ? mix(shapeSDF(A, p), dB, k) - swell : dB;
    d *= size;
    vec3 col0 = moving ? mix(shapeColor(A), shapeColor(B), clamp(k, 0.0, 1.0)) : shapeColor(B);

    // ---- draw: flat fill, soft self glow, and a ring popping out when a change starts
    vec3 col = vec3(0.0);
    float od = max(d, 0.0);
    col += col0 * (exp(-od * 45.0) * 0.35 + exp(-od * 10.0) * 0.08) * glowAmount;
    if (moving && x < 0.9) {
        float ring = abs(length(uv) - (size * 1.1 + x * 0.35));
        col += col0 * exp(-ring * 180.0) * (1.0 - x / 0.9) * 0.6;
    }
    // rainbow bands around the symbol (stepped hues, as the old Rainbow Hex)
    float rbw = max(rainbow, booping ? boopRainbow * smoothstep(0.0, 0.3, bt) * (1.0 - smoothstep(2.6, 3.4, bt)) : 0.0);
    if (rbw > 0.001) {
        float spr = max(rainbowSpread, 1e-3);
        float tb = clamp(od / spr, 0.0, 1.0);
        float hue = floor(fract(tb + fract(rainbowSpeedPhase)) * 31.0) / 31.0;
        float edge = 1.0 - smoothstep(0.8 * spr, spr, od);
        col = mix(col, hsv2rgb(hue, 1.0, 1.0), edge * clamp(rbw, 0.0, 1.0));
    }
    col = mix(col, col0, smoothstep(aa, -aa, d));

    fragColor = vec4(col, 1.0);
}
