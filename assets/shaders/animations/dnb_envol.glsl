#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — DnB Envol (2026-12-06)
//  Flying, carried by nothing: every bar builds, lights up, rushes past and banks 90°.
//  Every move LANDS on its beat (2026-12-06): it accelerates through the half beat before and hits the beat
//  at full speed, with a flash of light (a move that starts on the beat is seen late).
//    beat 1  a wide sheet of chevrons (pointing up) lands from below
//    beat 2  a second sheet (pointing down) lands from above
//    beat 3  they pass through each other and lock into a lattice of diamonds over the whole screen,
//            a big framed diamond in the middle; light then runs along the strokes from the centre
//    beat 4  flash, then the lattice rushes past us while everything banks 90°: the next bar comes
//            from the side
//  Behind, a landscape seen from very high (three layers of dots and dashes, the nearest fastest)
//  streams away under us and banks with us; speed lines run along the rim.
//  Strokes keep one chosen width; flat, self-glowing. Kicks: the tempo, or the real kicks (mic).
//  Colours: colorB (follows the palette) the rising sheet, colorC (its companion) the falling one.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D iChannel0;   // audio (optional: real kicks)

in vec2 v_fragCoord;
out vec4 fragColor;

uniform vec3 bgColor;
uniform vec3 colorB;
uniform vec3 colorC;
uniform float intensity;
uniform float bpm;
uniform float bpmPhase;          // ∫ bpm dt (renderer) ; en spectacle, la position du morceau (temps 1 = début de mesure)
uniform float audioReact;        // 0 = tempo only, 1 = the real kicks also drive the pulse
uniform float beatOffset;        // beats (0..3): shifts the cycle (in a show the music clock already puts beat 1 on the downbeat)

const float PI = 3.14159265359;
const float K = 0.58;            // chevron slope
const float SP = 0.068;          // spacing of the strokes in a sheet
const float N = 7.0;             // strokes per sheet

float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

const float AP = 0.5;             // the approach: a move takes the half beat before the beat it lands on

// a move landing at bar position k: 0 until k - AP, then accelerating, 1 exactly at k (full speed: an impact)
float land(float c, float k) {
    float x = clamp((c - (k - AP)) / AP, 0.0, 1.0);
    return x * x * x;
}

// the flash of an impact at bar position k
float impact(float c, float k) {
    return c >= k ? exp(-(c - k) * 7.0) : 0.0;
}

// a sheet of N chevron strokes; dir +1: pointing up (apex at the top), -1: pointing down.
// returns (coverage, distance from the centre along the stroke)
vec2 sheet(vec2 p, float yc, float dir, float px, float glowFront) {
    float best = 0.0;
    float k = 1.0 / sqrt(1.0 + K * K);
    for (float i = 0.0; i < N; i += 1.0) {
        float y0 = yc - dir * i * SP;                       // the front stroke leads, the others trail
        float y = y0 - dir * K * abs(p.x);
        float d = abs(p.y - y) * k;
        float w = px * (i < 0.5 ? 2.6 : 1.3);                // the leading stroke bolder, the rest fine
        float c = smoothstep(w + px, w - px * 0.5, d) * (i < 0.5 ? 1.0 : 0.75 - 0.1 * i + 0.4 * glowFront);
        best = max(best, c);
    }
    return vec2(best, abs(p.x));
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float px = 1.0 / min(res.x, res.y);
    float r = length(uv);

    // ---- time: beats, the 16-beat phrase, the bar, the beat in the bar
    float beats = bpmPhase / 60.0 + beatOffset;
    float kick = exp(-fract(beats) * 5.0);
    // the distance flown: one step per beat plus a surge on each beat (the integral of the kick, so it only
    // ever moves forward, and the same on every beat however long the song has played)
    float surge = (floor(beats) * (1.0 - exp(-5.0)) + (1.0 - kick)) / 5.0;
    float flown = beats + 0.6 * surge;
    float bass = 0.0;
    for (int i = 2; i < 26; i += 3) bass += texelFetch(iChannel0, ivec2(i, 0), 0).x;
    kick = max(kick, smoothstep(0.45, 0.9, bass / 8.0) * audioReact);
    // the bar, counted from half a beat before its downbeat (where its first move starts): the beats of the
    // bar land at c = 0.5, 1.5, 2.5, 3.5
    float ph = (beats + AP) / 4.0;
    float n = floor(ph);
    float c = fract(ph) * 4.0;

    // ---- banking: a quarter turn per bar, whipped from the flash (beat 4) to the next approach
    float xb = clamp((c - 3.5) / 0.5, 0.0, 1.0);
    float bank = 1.0 - (1.0 - xb) * (1.0 - xb);
    float ang = (n + bank) * PI * 0.5;
    vec2 p = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * uv;

    vec3 col = bgColor;

    // ---- the landscape far below: three layers streaming down (we fly up), nearest fastest
    for (float L = 0.0; L < 3.0; L += 1.0) {
        float sc = 7.0 + L * 6.0;
        float spd = 0.55 - L * 0.15;
        vec2 g = p * sc + vec2(L * 13.7, flown * spd * sc * 0.25);
        vec2 id = floor(g), f = fract(g) - 0.5;
        float h = hash(id + L * 31.0);
        float len = 0.06 + 0.32 * (0.55 - L * 0.15);                  // faster layers draw longer dashes
        vec2 o = vec2(h - 0.5, hash(id + 7.0) - 0.5) * 0.5;
        vec2 q = f - o;
        float dd = length(vec2(q.x, max(abs(q.y) - len, 0.0)));
        float dot_ = smoothstep(0.06, 0.02, dd) * step(0.62, h);
        col += mix(colorC, colorB, h) * dot_ * (0.16 + 0.12 * (2.0 - L)) * (0.7 + 0.3 * kick);
    }

    // ---- speed lines along the rim
    float ra = atan(p.y, p.x);
    float lane = floor(ra / (2.0 * PI) * 48.0);
    float hl = hash(vec2(lane, 3.0));
    float rate = hl > 0.85 ? 2.0 : 1.0;                    // a dash every beat (some every half beat),
    float run = fract(p.y * 1.5 - beats * rate + floor(hl * 16.0) / 4.0);   // starting on a 16th
    float rim = smoothstep(0.37, 0.47, r) * step(0.6, hl);
    float sl = rim * smoothstep(0.0, 0.05, run) * smoothstep(0.35, 0.05, run)
             * smoothstep(px * 2.0, 0.0, abs(fract(ra / (2.0 * PI) * 48.0) - 0.5) * r * 2.0 * PI / 48.0);
    col += mix(colorB, vec3(1.0), 0.3) * sl * 0.85;

    // ---- the two sheets
    float yA, yB, zoom = 1.0, fade = 1.0, draw = 0.0, flash = 0.0;
    float rest = 0.10;                                     // where each sheet's front waits before they meet
    float meet = 0.24;                                     // they pass through each other: the overlap is the lattice
    if (c < 1.0)      { yA = mix(-0.75, -rest, land(c, 0.5)); yB = 1.6; }            // beat 1: A lands
    else if (c < 2.0) { yA = -rest; yB = mix(0.75, rest, land(c, 1.5)); }            // beat 2: B lands
    else if (c < 3.5) {                                    // beat 3: they lock; then light runs out
        float m = land(c, 2.5);
        yA = mix(-rest, meet, m); yB = mix(rest, -meet, m);
        draw = clamp((c - 2.5) / 0.7, 0.0, 1.0);
    } else {                                               // beat 4: flash, then it rushes past us as we bank
        yA = meet; yB = -meet; draw = 1.0;
        flash = exp(-(c - 3.5) * 8.0);
        zoom = 1.0 + 5.0 * xb * xb;
        fade = 1.0 - smoothstep(0.3, 1.0, xb);
    }
    float hit = max(impact(c, 0.5), max(impact(c, 1.5), impact(c, 2.5)));   // the sheet that just landed glows
    vec2 pz = p / zoom;
    float pxz = px / zoom;
    float front = kick * 0.6;
    vec2 A = sheet(pz, yA, 1.0, pxz, front);
    vec2 B = sheet(pz, yB, -1.0, pxz, front);
    // light running out along the strokes from the centre (bar 3), held through bar 4
    float lit = 0.55 + 0.45 * kick + 0.8 * hit;
    lit += 0.9 * smoothstep(draw * 0.75, draw * 0.75 - 0.06, max(A.y, B.y)) * step(0.001, draw);
    vec3 sheets = colorB * A.x + colorC * B.x;
    sheets = mix(sheets, mix(sheets, vec3(1.0), 0.6), flash * max(A.x, B.x));
    col += sheets * lit * fade;
    col += mix(colorB, colorC, 0.5) * flash * 0.25 * exp(-r * 3.0);   // the whole sky lights on the flash

    col *= intensity * smoothstep(0.5, 0.47, r);
    fragColor = vec4(col, 1.0);
}
