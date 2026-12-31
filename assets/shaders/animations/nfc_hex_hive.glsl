#version 300 es
precision highp float;

// NFC HEX HIVE - the whole Nordic Fuzzcon in a hive: every attendee badge picture in its own hexagon cell,
// a honeycomb that drifts slowly past. Now and then a cell turns over and shows someone else, and light
// runs along the comb like activity in a hive.
// Boop: the camera dives onto the cell nearest the middle (it fills the screen) and the attendee's
// nickname appears under it, then it pulls back out. The boop only zooms in: nothing is swapped.
// Textures built by nfc_board/build_nfc_views.py (local data). Flat look. 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uHive;       // badges, 96 px tiles, 42 per row
uniform sampler2D uNames;      // nicknames, 192 x 24 strips, 10 per row, one name per colour channel
uniform sampler2D uInfo;       // 1 x 1: count

uniform vec3  bgColor;         // gaps between the cells
uniform vec3  accentColor;     // cell outlines, nickname
uniform float cellSize;        // cell radius (screen radius = 0.5)
uniform float driftSpeed;      // camera drift
uniform float driftSpeedPhase;       // ∫ driftSpeed dt, summed by the renderer (replaces iTime * driftSpeed: a change of driftSpeed never jumps)
uniform float swapEvery;       // mean seconds between two swaps of the same cell

in vec2 v_fragCoord;
out vec4 fragColor;

const float S3 = 1.7320508;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
// pointy-top hex cells: local coords (inradius 0.5) and cell id
vec4 hexCell(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexD(vec2 p) { p = abs(p); return max(p.x, dot(p, vec2(0.5, 0.8660254))); }   // 0.5 on the edge
float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

vec2 camPath(float s) {                                   // s : driftSpeedPhase (distance drifted)
    return vec2(s * 0.35 + sin(s * 0.13) * 1.5, cos(s * 0.11) * 1.2 + sin(s * 0.07) * 0.8);
}
// who is in a cell at time t (and how far its current turn-over is)
float personAt(vec2 id, float t, int n, out float flip) {
    float per = max(swapEvery, 5.0) * (0.6 + 0.8 * hash21(id + 7.0));
    float off = hash21(id + 3.0) * per;
    float k = floor((t + off) / per);
    float ph = (t + off) - k * per;
    flip = 1.0 - smoothstep(0.0, 0.6, ph);           // 1 just after a swap -> 0
    float h = hash21(id * 0.917 + k * 13.37);
    return floor(h * float(n));
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float t = iTime;
    ivec4 inf = ivec4(texelFetch(uInfo, ivec2(0, 0), 0) * 255.0 + 0.5);
    int n = max(inf.r * 256 + inf.g, 1);
    float cs = max(cellSize, 0.02);

    // ---------------------------------------------------------------- camera (+ boop dive)
    vec2 cam = camPath(driftSpeedPhase);
    float zoom = 1.0;
    float bt = iBoopTime;
    vec2 targetId = vec2(0.0);
    float dive = 0.0;
    if (bt >= 0.0 && bt < 7.0) {
        // the cell nearest the middle when the boop started (cells are computed in "cell units")
        vec2 cam0 = camPath(driftSpeedPhase - bt * driftSpeed);
        vec4 h0 = hexCell(cam0);
        targetId = h0.zw;
        vec2 tc = targetId * vec2(1.0, S3);
        dive = ease(bt / 0.8) * (1.0 - ease((bt - 5.5) / 1.2));
        cam = mix(cam, tc, dive);
        zoom = mix(1.0, 0.42 / cs, dive);              // the cell fills most of the screen
    }
    // screen -> comb, in cell units (inradius 0.5 = cs)
    vec2 w = cam + p / (cs * 2.0 * 0.8660254) / zoom;
    vec4 hc = hexCell(w);
    vec2 id = hc.zw;
    float fl;
    float who = personAt(id, t, n, fl);
    // the cell we dive on keeps the person it had when the boop started
    if (dive > 0.0 && id == targetId) { float f2; who = personAt(id, t - bt, n, f2); fl = 0.0; }

    // turn-over: squash horizontally, the old person before half way (not drawn: it is edge-on)
    vec2 lp = hc.xy;
    float squash = abs(cos(fl * 3.14159));
    lp.x /= max(squash, 0.03);
    float d = hexD(lp);
    float gap = 0.035 + 0.01 / zoom;
    float aa = fwidth(hexD(hc.xy)) * 1.2 + 1e-4;
    float inside = smoothstep(0.5 - gap + aa, 0.5 - gap - aa, d);

    // badge picture: the square tile is fitted over the hexagon
    vec2 uv = lp / 1.0 + 0.5;
    int wi = int(who);
    float tcol = float(wi % 42), trow = float(wi / 42);
    vec3 img = texture(uHive, vec2((tcol + clamp(uv.x, 0.0, 1.0)) / 42.0, 1.0 - (trow + 1.0 - clamp(uv.y, 0.0, 1.0)) / 42.0)).rgb;

    // hive activity: light pulses travelling along the comb
    vec2 cw = id * vec2(1.0, S3);
    float wave = pow(0.5 + 0.5 * sin(dot(cw, vec2(0.21, 0.13)) - t * 1.3), 14.0);
    float edgeL = smoothstep(aa * 2.0, 0.0, abs(d - (0.5 - gap)));
    vec3 col = bgColor;
    col = mix(col, img * (0.82 + 0.18 * hash21(id + 1.0)), inside);
    col += accentColor * edgeL * (0.25 + 0.75 * wave) * inside;
    // the dive target gets a bright outline
    if (dive > 0.0 && id == targetId) col += accentColor * edgeL * dive * 1.5;

    // ---------------------------------------------------------------- nickname under the zoomed cell
    if (dive > 0.01) {
        vec2 np = p - vec2(0.0, -0.4);
        vec2 nh = vec2(0.27, 0.034);
        if (abs(np.x) < nh.x && abs(np.y) < nh.y) {
            int tw = int(personAt(targetId, t - bt, n, fl));
            int ch = tw % 4, k = tw / 4;
            float sx = float(k % 10), sy = float(k / 10);
            float rows = float(textureSize(uNames, 0).y) / 24.0;
            vec2 nuv = np / nh * 0.5 + 0.5;
            vec4 nt = texture(uNames, vec2((sx + nuv.x) / 10.0, 1.0 - (sy + 1.0 - nuv.y) / rows));
            float a = ch == 0 ? nt.r : (ch == 1 ? nt.g : (ch == 2 ? nt.b : nt.a));
            float plate = smoothstep(0.0, 0.01, nh.x - abs(np.x)) * dive;
            col = mix(col, bgColor * 0.6, plate * 0.85);
            col = mix(col, vec3(1.0), a * dive);
            col += accentColor * smoothstep(0.003, 0.0, abs(abs(np.y) - nh.y)) * dive;
        }
    }
    col *= 1.0 - 0.45 * smoothstep(0.3, 0.52, length(p));
    fragColor = vec4(col, 1.0);
}
