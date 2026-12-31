#version 300 es
precision highp float;

// ASCII ART (2026-12-01)
// Any image or video turned into monochrome ASCII art, live: the screen is cut into character cells,
// each cell takes the brightness of the picture under it and gets the glyph with the same amount of ink
// (ramp measured on the real font, ascii_ramp.png). On sharp edges the glyph follows the contour
// (| / - \) like hand-made ASCII art. Boop: colour spreads from the centre as a wave, every character
// taking the picture's colour, then the art goes back to monochrome.
// The source is the uImage resource (type image or video), chosen in config.yaml.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoop;          // 0..1 while the nose is touched (blended)
uniform float iBoopTime;      // s since the last boop started, -1 never
uniform sampler2D uImage;     // the picture / video
uniform sampler2D uFont;      // ascii_font.png
uniform sampler2D uRamp;      // ascii_ramp.png

uniform vec3  inkColor;       // monochrome phosphor
uniform vec3  bgColor;        // background
uniform float rows;           // character rows across the screen (30 = default font size)
uniform float contrast;       // 1 = as is
uniform float brightness;     // -0.5..0.5
uniform float edges;          // contour glyphs (0 = density only)
uniform float glow;           // halo around the glyphs
uniform float invert;         // 1 = dark parts get the ink (for pictures on white)
uniform float boopColor;      // 1 = boop turns the art to colour
uniform float zoom;           // >1 crops into the picture (letterboxed videos)

in vec2 v_fragCoord;
out vec4 fragColor;

// atlas geometry: must match build_ascii.py
const float ADV = 12.0, PAD = 4.0, LH = 24.0, CW = 20.0;
const float AW = 320.0, AH = 144.0;

vec3 pic(vec2 p) { return texture(uImage, clamp(p / max(zoom, 0.1) + 0.5, 0.0, 1.0)).rgb; }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float tone(float l) {
    l = mix(l, 1.0 - l, invert);
    return clamp((l - 0.5) * contrast + 0.5 + brightness, 0.0, 1.0);
}
// glyph `code` at (fx, fy) in the cell (0..1, fy up); .r = ink, .g = halo
vec2 glyph(int code, vec2 f) {
    if (code <= 32) return vec2(0.0);
    int i = code - 32;
    float cx = float(i - (i / 16) * 16), cy = float(i / 16);
    vec2 a = vec2(cx * CW + PAD + f.x * ADV, cy * LH + (1.0 - f.y) * LH);
    return texture(uFont, vec2(a.x / AW, 1.0 - a.y / AH)).rg;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float r = length(uv);

    // ---- character cell
    float h = 1.0 / max(rows, 4.0), w = h * ADV / LH;
    vec2 cs = vec2(w, h);
    vec2 cid = floor(uv / cs);
    vec2 f = uv / cs - cid;
    vec2 cc = (cid + 0.5) * cs;                          // cell centre

    // average colour under the cell (4 taps), brightness of the 4 neighbours for the contours
    vec3 vc = 0.25 * (pic(cc + cs * vec2(-0.25, -0.25)) + pic(cc + cs * vec2(0.25, -0.25))
                    + pic(cc + cs * vec2(-0.25, 0.25)) + pic(cc + cs * vec2(0.25, 0.25)));
    float l = tone(luma(vc));
    // a little variation from cell to cell so flat areas get an ASCII texture instead of one repeated glyph
    float hsh = fract(sin(dot(cid, vec2(12.9898, 78.233))) * 43758.5453);
    l = clamp(l + (hsh - 0.5) * 0.09 * smoothstep(0.05, 0.3, l), 0.0, 1.0);
    float gx = tone(luma(pic(cc + vec2(w, 0.0)))) - tone(luma(pic(cc - vec2(w, 0.0))));
    float gy = tone(luma(pic(cc + vec2(0.0, h)))) - tone(luma(pic(cc - vec2(0.0, h))));

    // ---- glyph: density ramp, or a contour glyph on sharp edges
    int n = textureSize(uRamp, 0).x;
    int idx = clamp(int(l * float(n - 1) + 0.5), 0, n - 1);
    int code = int(texelFetch(uRamp, ivec2(idx, 0), 0).r * 255.0 + 0.5);
    float g = length(vec2(gx, gy));
    if (edges > 0.0 && g > 0.35 / edges && l > 0.08) {
        float a = atan(gy, gx) + 1.5707963;              // the edge runs across the gradient
        a = mod(a, 3.14159265);
        int k = int(floor(a / 0.7853982 + 0.5)) % 4;     // 0 -, 1 /, 2 |, 3 \  (0, 45, 90, 135 degrees)
        code = k == 0 ? 45 : (k == 1 ? 47 : (k == 2 ? 124 : 92));
    }
    vec2 gl = glyph(code, f);

    // ---- colour: monochrome, colour wave on boop
    float bt = iBoopTime;
    float amt = bt >= 0.0 ? smoothstep(0.0, 0.5, bt) * (1.0 - smoothstep(3.0, 4.2, bt)) : 0.0;
    amt = max(amt, iBoop) * boopColor;
    float front = amt * 0.85;
    float rc = length(cc);
    float colorMix = smoothstep(front, front - 0.1, rc);
    float ring = exp(-abs(rc - front) * 60.0) * step(0.001, amt) * (1.0 - smoothstep(0.75, 0.85, front));

    float m = max(max(vc.r, vc.g), max(vc.b, 0.05));
    vec3 vivid = mix(vc / m, vc * 1.4, 0.3);             // the picture's colour, full brightness
    vec3 mono = inkColor * (0.6 + 0.4 * l);
    vec3 ink = mix(mono, vivid, colorMix);
    ink = mix(ink, vec3(1.0), ring * 0.6);

    vec3 col = bgColor;
    col += ink * gl.g * 0.25 * glow;
    col = mix(col, ink, gl.r);
    col *= smoothstep(0.5, 0.48, r);                     // round screen edge
    fragColor = vec4(col, 1.0);
}
