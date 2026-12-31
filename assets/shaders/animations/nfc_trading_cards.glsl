#version 300 es
precision highp float;

// NFC TRADING CARDS - the protogens of Nordic Fuzzcon as collectible cards. One card at a time, held
// up and gently tilting in the light; the sponsor level is the rarity: gold = rainbow holo foil on the
// frame AND over the art, with sparkles; silver = silver foil with a little rainbow; bronze = copper
// sheen; attendee = plain card. Every cardTime seconds the card turns over (its hexagon back goes by)
// and the next one comes up.
// Boop: the card spins once on itself with a flare of foil (same card - the boop does not change it).
// Cards built by nfc_board/build_nfc_views.py (local data). 2026-11-30.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D uTcg;        // card atlas, 320 x 448 slots, 8 per row; alpha = foil mask
uniform sampler2D uTcgData;    // n x 1: R = rarity

uniform vec3  bgColor;         // background
uniform vec3  accentColor;     // background hexagons, card back
uniform float cardTime;        // seconds per card
uniform float tiltAmount;      // how much the card sways
uniform float holoStrength;    // foil intensity

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
vec4 hexCell(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexD(vec2 p) { p = abs(p); return max(dot(p, vec2(0.5, 0.8660254)), p.x); }
vec3 hue(float h) { return clamp(abs(fract(h + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0) - 1.0, 0.0, 1.0); }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }

vec4 cardTex(int i, vec2 uv) {
    float col = float(i % 8), row = float(i / 8);
    float rows = float(textureSize(uTcg, 0).y) / 448.0;
    return texture(uTcg, vec2((col + uv.x) / 8.0, 1.0 - (row + 1.0 - uv.y) / rows));
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y;
    float t = iTime;
    int n = max(textureSize(uTcgData, 0).x, 1);
    float ct = max(cardTime, 3.0);

    // ---------------------------------------------------------------- background: drifting hexagons
    vec4 hc = hexCell(p * 9.0 + vec2(t * 0.05, t * 0.03));
    float e = hexD(hc.xy);
    float tw = 0.5 + 0.5 * sin(t * 0.8 + hash21(hc.zw) * 6.28);
    vec3 col = bgColor;
    col += accentColor * 0.08 * smoothstep(0.47, 0.43, e) * tw;
    col += accentColor * 0.18 * smoothstep(0.03, 0.0, abs(e - 0.47));
    col *= 1.0 - 0.5 * smoothstep(0.2, 0.5, length(p));

    // ---------------------------------------------------------------- the card in 3D
    float k = floor(t / ct);
    float ph = t - k * ct;
    float spinT = 1.3;
    // turn-over to the next card at the end of each period: 0 -> 2 pi
    float spin = smoothstep(ct - spinT, ct, ph) * 2.0 * PI;
    // boop: one turn on itself (same card)
    float bt = iBoopTime;
    if (bt >= 0.0 && bt < 1.2) spin += smoothstep(0.0, 1.1, bt) * 2.0 * PI;
    int idx = int(mod(k, float(n)));
    int nextIdx = int(mod(k + 1.0, float(n)));
    float ay = sin(t * 0.55) * 0.32 * tiltAmount + spin;
    float ax = sin(t * 0.41 + 1.0) * 0.18 * tiltAmount;
    mat3 R = rotY(ay) * rotX(ax);
    // camera looking at the card plane (through the origin, normal R * z)
    vec3 ro = vec3(0.0, 0.0, -2.2);
    vec3 rd = normalize(vec3(p, 2.2));
    vec3 nrm = R * vec3(0.0, 0.0, -1.0);
    float den = dot(rd, nrm);
    float tt = -dot(ro, nrm) / den;
    vec3 X = ro + rd * tt;
    vec3 L = transpose(R) * X;                       // card local coordinates
    vec2 half_ = vec2(0.205, 0.287) * 1.2;           // 320 x 448, as big as the round screen allows
    vec2 q = L.xy;
    float dc = sdBox(q, half_ - 0.02) - 0.02;
    bool back = dot(nrm, rd) > 0.0;                  // seeing the back
    float aa = 1.5 / iResolution.y;

    if (dc < aa) {
        vec3 c;
        // which front: the next card once the turn-over has passed half way
        int ci = (ph > ct - spinT * 0.5 && spin > PI) ? nextIdx : idx;
        float boopFlare = (bt >= 0.0 && bt < 1.6) ? sin(clamp(bt / 1.6, 0.0, 1.0) * PI) : 0.0;
        if (back) {
            // card back: dark blue, hexagon pattern, big hexagon emblem
            vec2 bq = vec2(-q.x, q.y);
            c = vec3(0.05, 0.08, 0.2);
            vec4 bh = hexCell(bq * 30.0);
            c += accentColor * 0.12 * smoothstep(0.06, 0.0, abs(hexD(bh.xy) - 0.45));
            float big = hexD(vec2(bq.y, bq.x) / 0.13);
            c = mix(c, accentColor, smoothstep(0.03, 0.0, abs(big - 1.0)) + smoothstep(0.62, 0.6, big) * 0.8);
            c = mix(c, vec3(1.0), smoothstep(0.32, 0.3, big));
            c = mix(c, accentColor * 0.6, smoothstep(0.01, 0.0, abs(sdBox(bq, half_ - 0.025) + 0.0)) );
        } else {
            vec2 uv = q / half_ * 0.5 + 0.5;
            vec4 tx = cardTex(ci, uv);
            c = tx.rgb;
            int rar = int(texelFetch(uTcgData, ivec2(ci, 0), 0).r * 255.0 + 0.5);
            float foilFrame = smoothstep(0.75, 0.6, tx.a);                  // alpha 160 = frame
            float foilArt = smoothstep(0.9, 0.85, tx.a) * (1.0 - foilFrame); // alpha 210 = gold full art
            // view-dependent position along the foil (moves as the card tilts)
            float view = ay * 1.3 + ax * 0.9;
            float band = uv.x * 1.6 + uv.y * 0.9 + view;
            float sheen = pow(0.5 + 0.5 * sin(band * 6.0 - t * 0.4), 6.0);
            float hs = holoStrength * (1.0 + 1.5 * boopFlare);
            if (rar == 3) {
                vec3 holo = hue(band * 0.8 + t * 0.03);
                c = mix(c, c * 0.6 + holo * 0.7, foilFrame * 0.65 * hs);
                c += holo * foilArt * 0.22 * hs * (0.4 + sheen);
                c += vec3(1.0, 0.95, 0.8) * sheen * foilFrame * 0.5 * hs;
                // sparkles
                vec2 sg = floor(uv * vec2(60.0, 84.0));
                float sp = step(0.985, hash21(sg)) * pow(0.5 + 0.5 * sin(t * 5.0 + hash21(sg + 3.0) * 40.0 + view * 8.0), 8.0);
                c += vec3(1.0) * sp * (foilFrame + foilArt) * hs;
            } else if (rar == 2) {
                vec3 holo = hue(band * 0.6);
                c = mix(c, vec3(0.85, 0.88, 0.95) * (0.6 + 0.6 * sheen) + holo * 0.12, foilFrame * 0.7 * hs);
            } else if (rar == 1) {
                c = mix(c, vec3(0.8, 0.5, 0.28) * (0.55 + 0.7 * sheen), foilFrame * 0.7 * hs);
            }
            // gloss over the whole card
            c += vec3(1.0) * pow(0.5 + 0.5 * sin(band * 2.0 + 1.0), 24.0) * 0.12;
        }
        // light falls off as the card turns away
        c *= 0.55 + 0.45 * abs(den);
        // soft shadow under the card, then the card
        col = mix(col, c, smoothstep(aa, -aa, dc));
    }
    // drop shadow (flat, behind)
    float sh = sdBox(p - vec2(0.012, -0.015), half_ * vec2(abs(cos(ay)), 1.0) - 0.02) - 0.02;
    if (dc >= aa) col *= 1.0 - 0.35 * smoothstep(0.03, -0.01, sh);
    fragColor = vec4(col, 1.0);
}
