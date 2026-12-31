#version 300 es
precision highp float;

// TERMINAL - Proto Shell (2026-12-01)
// A shell session on a round screen: "proto" types commands (neofetch, ls emotions/, sensors, ping human,
// sudo apt install hugs...) and gets real answers: the time, the Pi and visor temperatures, the fan, the
// current expression. The lines hug the left edge of the circle and follow its curve as they scroll up;
// a tmux-like status bar sits at the bottom. Boop: the running command is interrupted (^C), the "kernel"
// reports nose contact, then "clear".
// Text and timing come from term_script.png, the glyphs from term_font.png (Shader-Propositions/terminal/
// build_terminal.py): edit the session there, not here.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform float iFace;
uniform float iFaceTime;
uniform vec4 iSensors;      // head temp C, humidity %, fan %, fan rpm (-1 unknown)
uniform vec4 iSystem;       // Pi cpu %, Pi temp C, mem %, Pi fan %
uniform vec4 iDate;         // year, month, day, seconds of the day
uniform sampler2D uFont;
uniform sampler2D uScript;

uniform vec3  bgColor;      // screen background
uniform vec3  textColor;    // phosphor
uniform vec3  promptColor;  // user name, status bar
uniform vec3  accentColor;  // paths, logo
uniform vec3  alertColor;   // errors, boop
uniform float textSize;     // row height (1)
uniform float glow;         // phosphor halo
uniform float scanlines;    // CRT lines (0 = off)
uniform float curvature;    // CRT bulge (0 = flat)

in vec2 v_fragCoord;
out vec4 fragColor;

// atlas geometry: must match build_terminal.py
const float ADV = 36.0, PAD = 12.0, LH = 72.0, CW = 60.0;
const float AW = 960.0, AH = 504.0;      // 16 x 7 cells
const int COLS = 32;
const float THINK = 0.45, STEP = 0.075, JIT = 0.035;

int H;   // script texture height

vec4 sc(int col, int line) { return texelFetch(uScript, ivec2(col, H - 1 - line), 0); }
int b8(float v) { return int(v * 255.0 + 0.5); }
int hdr(int i) { vec4 t = sc(i, 0); return b8(t.r) * 256 + b8(t.g); }
float lineStart(int line) { vec4 t = sc(COLS, line); return float(b8(t.r) * 256 + b8(t.g)) / 20.0; }
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }

// number of lines of [first, first+n) that started at or before tau (they are sorted)
int countLE(int first, int n, float tau) {
    int lo = 0, hi = n;
    for (int it = 0; it < 9; it++) {
        if (lo >= hi) break;
        int mid = (lo + hi) / 2;
        if (lineStart(first + mid) <= tau) lo = mid + 1; else hi = mid;
    }
    return lo;
}

// character k of a right-aligned number of width w with dec decimals ("--" when unknown)
int numChar(float v, int k, int w, int dec) {
    if (v < 0.0) return (k >= w - 2) ? 45 : 32;
    int p = w - 1 - k;                                  // position from the right
    if (dec > 0 && p == dec) return 46;                 // '.'
    int di = (dec > 0 && p > dec) ? p - 1 : p;          // digit index from the right
    int n = int(floor(v * pow(10.0, float(dec)) + 0.5));
    int d = int(mod(floor(float(n) / pow(10.0, float(di))), 10.0));
    if (di > dec && float(n) < pow(10.0, float(di))) return 32;   // no leading zeros
    return 48 + d;
}
int two(int v, int k) { return 48 + (k == 0 ? v / 10 : v - (v / 10) * 10); }

int fieldChar(int f, int k, int faceLine) {
    float s = iDate.w;
    int hh = int(s / 3600.0), mm = int(mod(s, 3600.0) / 60.0), ss = int(mod(s, 60.0));
    if (f == 1 || f == 2) {                              // HH:MM:SS / HH:MM
        if (k == 2 || k == 5) return 58;
        int v = k < 2 ? hh : (k < 5 ? mm : ss);
        return two(v, k == 0 || k == 3 || k == 6 ? 0 : 1);
    }
    if (f == 3) {                                        // YYYY-MM-DD
        if (k == 4 || k == 7) return 45;
        if (k < 4) return numChar(iDate.x, k, 4, 0);
        return two(int(k < 7 ? iDate.y : iDate.z), (k == 5 || k == 8) ? 0 : 1);
    }
    if (f == 4) return numChar(iSystem.y, k, 4, 1);
    if (f == 5) return numChar(iSystem.x, k, 3, 0);
    if (f == 6) return numChar(iSystem.z, k, 3, 0);
    if (f == 7) return numChar(iSensors.x, k, 4, 1);
    if (f == 8) return numChar(iSensors.y, k, 3, 0);
    if (f == 9) return numChar(iSensors.w, k, 4, 0);
    if (f == 10) {
        int fl = faceLine + clamp(int(iFace + 0.5), 0, 12);
        int c = b8(sc(k, fl).r);
        return c == 0 ? 32 : c;
    }
    return 63;
}

// code and colour class of a cell, 0 if empty or not typed yet. now = seconds since the line started
int cellAt(int line, int col, float now, int faceLine, out int cls) {
    cls = 0;
    if (col < 0 || col >= COLS) return 0;
    vec4 info = sc(COLS, line);
    int len = b8(sc(COLS + 1, line).r);
    if (col >= len) return 0;
    if (b8(info.b) == 1) {                               // typed command
        int p = b8(info.a);
        if (col >= p) {
            float j = float(col - p);
            if (now < THINK + j * STEP + JIT * hash(j + float(line) * 7.1)) return 0;
        }
    }
    vec4 t = sc(col, line);
    cls = b8(t.g);
    int fb = b8(t.b);
    if (fb > 0) return fieldChar(fb / 16, fb - (fb / 16) * 16, faceLine);
    return b8(t.r);
}
// how many characters of a typed line are visible (for the cursor)
int typedCount(int line, float now) {
    vec4 info = sc(COLS, line);
    int len = b8(sc(COLS + 1, line).r);
    int p = b8(info.a);
    int n = p;
    for (int c = 0; c < COLS; c++) {
        if (p + c >= len) break;
        float j = float(c);
        if (now < THINK + j * STEP + JIT * hash(j + float(line) * 7.1)) break;
        n++;
    }
    return n;
}

// atlas sample of glyph `code`, at x (in advances, -PAD/ADV..1+PAD/ADV) and fy (0 bottom .. 1 top of the row)
vec2 glyph(int code, float ax, float fy) {
    if (code <= 32) return vec2(0.0);
    int i = code - 32;
    float cx = float(i - (i / 16) * 16), cy = float(i / 16);
    vec2 p = vec2(cx * CW + PAD + ax * ADV, cy * LH + (1.0 - fy) * LH);
    return texture(uFont, vec2(p.x / AW, 1.0 - p.y / AH)).rg;
}

vec3 classColor(int c) {
    if (c == 1) return promptColor;
    if (c == 2) return accentColor;
    if (c == 3) return textColor * 0.5;
    if (c == 4) return alertColor;
    if (c == 5) return mix(textColor, vec3(1.0), 0.55);
    return textColor;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float rr = dot(uv, uv);
    uv *= 1.0 + curvature * 0.35 * rr;                   // CRT bulge
    H = textureSize(uScript, 0).y;

    int mainFirst = hdr(0), mainN = hdr(1);
    float loopLen = float(hdr(2)) / 20.0;
    int boopFirst = hdr(3), boopN = hdr(4);
    float boopDur = float(hdr(5)) / 20.0;
    int faceLine = hdr(6), statusLine = hdr(7), promptLine = hdr(8);

    // ---- which lines are on screen
    float bt = iBoopTime;
    bool boop = bt >= 0.0 && bt < boopDur;
    float tMain = boop ? iTime - bt : iTime;             // ^C freezes the running command
    float loopN = floor(tMain / loopLen);
    float tau = tMain - loopN * loopLen;
    float lowTau = (!boop && bt >= 0.0) ? (iTime - bt + boopDur) - loopN * loopLen : -1.0;  // cleared after a boop
    int hi = countLE(mainFirst, mainN, tau) - 1;
    int lo = lowTau > 0.0 ? countLE(mainFirst, mainN, lowTau - 0.001) : 0;
    int nMain = max(hi - lo + 1, 0);
    int nBoop = boop ? countLE(boopFirst, boopN, bt) : 0;

    // newest line: scroll animation and cursor
    int newest = -1; float newNow = 0.0;
    if (nBoop > 0) { newest = boopFirst + nBoop - 1; newNow = bt - lineStart(newest); }
    else if (nMain > 0) { newest = mainFirst + hi; newNow = tau - lineStart(newest); }
    bool bare = newest < 0;                              // empty screen: a bare prompt
    if (bare) { newest = promptLine; newNow = 99.0; }
    float p = smoothstep(0.0, 0.12, newNow);

    // ---- layout: row 0 (newest) at y0, older rows above; text starts at the circle's left edge
    float h = 0.06 * textSize, cw = h * ADV / LH;
    float y0 = -0.22;
    float R = 0.485;
    vec3 col = bgColor * (0.85 + 0.15 * smoothstep(0.5, 0.0, sqrt(rr)));

    float rowF = (uv.y - y0) / h + (1.0 - p);
    int r = int(floor(rowF));
    float fy = rowF - float(r);
    float yc = y0 + (float(r) + 0.5 - (1.0 - p)) * h;    // centre of this row on screen
    float ink = 0.0, halo = 0.0; vec3 inkCol = textColor;
    bool cursor = false;
    if (r >= 0 && yc < 0.44) {
        int line = -1; float now = 0.0;
        if (bare) { if (r == 0) { line = promptLine; now = 99.0; } }
        else if (r < nBoop) { line = boopFirst + nBoop - 1 - r; now = bt - lineStart(line); }
        else if (r - nBoop < nMain) { line = mainFirst + hi - (r - nBoop); now = tau - lineStart(line); }
        if (line >= 0) {
            float hw = sqrt(max(R * R - yc * yc, 0.0));
            float x0 = -hw + 0.045;
            float cx = (uv.x - x0) / cw;
            int c = int(floor(cx));
            float fx = cx - float(c);
            int cls;
            int code = cellAt(line, c, now, faceLine, cls);
            vec2 g = glyph(code, fx, fy);
            ink = g.r; halo = g.g; inkCol = classColor(cls);
            // the neighbours' halo spills into this cell
            int cl2;
            if (fx * ADV < PAD) halo = max(halo, glyph(cellAt(line, c - 1, now, faceLine, cl2), fx + 1.0, fy).g);
            if ((1.0 - fx) * ADV < PAD) halo = max(halo, glyph(cellAt(line, c + 1, now, faceLine, cl2), fx - 1.0, fy).g);
            // cursor on the newest line
            if (r == 0 && line == newest && b8(sc(COLS, line).b) == 1) {
                int tc = typedCount(line, now);
                bool typing = tc < b8(sc(COLS + 1, line).r) && now > THINK;
                bool on = typing || mod(iTime, 1.06) < 0.6;
                if (c == tc && on && fx > 0.06 && fx < 0.94 && fy > 0.1 && fy < 0.92) cursor = true;
            }
            // older lines dim towards the top, text fades out at the right edge of the circle
            float fade = mix(1.0, 0.45, smoothstep(0.05, 0.42, yc)) * smoothstep(hw - 0.005, hw - 0.06, uv.x);
            ink *= fade; halo *= fade;
        }
    }
    col += inkCol * halo * 0.35 * glow;
    col = mix(col, inkCol, clamp(ink, 0.0, 1.0));
    if (cursor) col = mix(textColor, bgColor, clamp(ink, 0.0, 1.0)) + textColor * 0.15 * glow;

    // ---- status bar
    float yb = y0 - 1.35 * h;
    float bh = abs(uv.y - yb);
    float bhalf = sqrt(max(R * R - yb * yb, 0.0)) - 0.05;
    if (bh < 0.5 * h * 0.92 && abs(uv.x) < bhalf) {
        float flash = 1.0 + 0.6 * exp(-iFaceTime * 4.0);   // lights up when the expression changes
        vec3 bar = promptColor * 0.85 * min(flash, 1.6);
        int len = b8(sc(COLS + 1, statusLine).r);
        float sx = (uv.x + float(len) * cw * 0.5) / cw;
        int c = int(floor(sx));
        float sfy = (uv.y - (yb - 0.5 * h)) / h;
        int cls;
        int code = cellAt(statusLine, c, 99.0, faceLine, cls);
        float g = glyph(code, sx - float(c), sfy).r;
        col = mix(bar, bgColor * 0.6, g);
    } else if (bh < 0.5 * h * 0.92 + 0.004 && abs(uv.x) < bhalf + 0.004) {
        col += promptColor * 0.15 * glow;
    }

    // ---- boop: a short glitch when ^C hits
    if (bt >= 0.0 && bt < 0.35) {
        float k = 1.0 - bt / 0.35;
        float band = step(0.7, hash(floor(uv.y * 40.0) + floor(iTime * 30.0)));
        col += alertColor * band * 0.25 * k;
    }

    // ---- CRT: scanlines, slight flicker, dark round edge
    col *= 1.0 - scanlines * 0.22 * (0.5 + 0.5 * sin(v_fragCoord.y * 3.14159 * 0.5));
    col *= 0.97 + 0.03 * sin(iTime * 57.0);
    col *= smoothstep(0.5, 0.46, sqrt(rr));
    fragColor = vec4(max(col, 0.0), 1.0);
}
