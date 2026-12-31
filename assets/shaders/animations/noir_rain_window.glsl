#version 300 es
precision highp float;

// NOIR - Rain Window
// A night street seen through a rainy window: out-of-focus street lights (bokeh), a buzzing neon
// hexagon (the proto's sign), raindrops on the glass acting as little lenses (through a drop the street is sharper and
// upside down), drops running down with their trail of droplets, film grain.
// Mostly black & white, warm sodium lights, the neon is the only strong colour.
// Proposal for ProtoMiggy (NFC crime noir theme), 2026-11-29.

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;

uniform vec3  neonColor;    // neon sign colour: the only saturated colour of the scene
uniform float rainAmount;   // 0 = dry glass, 1 = heavy rain
uniform float bokehSize;    // size of the blurred street lights
uniform float grain;        // film grain strength
uniform float neonFlicker;  // 0 = steady neon, 1 = badly buzzing tube

in vec2 v_fragCoord;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

float sdBox(vec2 p, vec2 b) {
    vec2 d = abs(p) - b;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}

// The street behind the glass. focus: 0 = blurred (through the glass), 1 = sharper (through a drop).
vec3 street(vec2 uv, float t, float focus) {
    // night sky fading into a faintly lit street
    vec3 col = mix(vec3(0.03, 0.028, 0.025), vec3(0.008, 0.01, 0.016), smoothstep(-0.45, 0.4, uv.y));
    for (int l = 0; l < 3; l++) {
        float fl = float(l);
        float sc = 3.2 + fl * 2.6;
        vec2 g = uv * sc + vec2(t * (0.01 + 0.012 * fl) + fl * 3.7, fl * 7.3);
        vec2 id = floor(g);
        vec2 f = fract(g) - 0.5;
        float h = hash21(id + fl * 13.1);
        // more lights low in the frame (street level), fewer up in the windows
        float prob = mix(0.75, 0.3, smoothstep(0.35, -0.25, (id.y + 0.5) / sc));
        if (h < prob) continue;
        vec2 o = (vec2(hash21(id + 3.1), hash21(id + 7.7)) - 0.5) * 0.4;
        float r = mix(0.16, 0.34, hash21(id + 1.7)) * bokehSize * mix(1.0, 0.4, focus);
        float d = length(f - o);
        float disc = smoothstep(r, r * mix(0.82, 0.96, focus), d) * (0.7 + 0.3 * smoothstep(0.0, r, d));
        float kind = hash21(id + 9.2);
        vec3 lamp = kind < 0.6 ? vec3(1.0, 0.62, 0.28)              // sodium
                  : kind < 0.85 ? vec3(1.0, 0.92, 0.8)              // warm white
                  : vec3(0.75, 0.85, 1.0);                           // cold white
        col += lamp * disc * mix(0.35, 0.9, kind) * (0.75 - 0.18 * fl);
    }
    return col;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;

    vec2 offs = vec2(0.0);   // where to look at the street from this pixel (refraction)
    float mask = 0.0;        // water coverage
    float rim = 0.0, spec = 0.0;

    // ---- static drops: lenses that flip and sharpen the street behind them
    const float GS = 16.0;
    vec2 g = uv * GS;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float life = fract(t * 0.04 + hash21(id) * 7.0);
    float present = step(1.0 - rainAmount * 0.6, hash21(id + 4.4))
                  * smoothstep(0.0, 0.04, life) * smoothstep(1.0, 0.75, life);
    vec2 o = (vec2(hash21(id + 1.3), hash21(id + 2.9)) - 0.5) * 0.5;
    float r = mix(0.1, 0.26, hash21(id + 5.1));
    vec2 dv = f - o;
    float dl = length(dv);
    float drop = smoothstep(r, r * 0.85, dl) * present;
    offs += -dv / GS * 6.0 * drop;
    rim = max(rim, smoothstep(r * 0.6, r, dl) * drop);
    spec = max(spec, smoothstep(r * 0.3, 0.0, length(dv - vec2(-0.35, 0.35) * r)) * drop);
    mask = max(mask, drop);

    // ---- running drops (one per column) and the droplets they leave behind
    float cols = 7.0;
    float cid = floor((uv.x + 0.5) * cols);
    float ch = hash21(vec2(cid, 3.7));
    if (ch < rainAmount * 0.9) {
        float speed = mix(0.1, 0.25, hash21(vec2(cid, 8.1)));
        float y0 = 0.6 - fract(t * speed + ch * 5.0) * 1.4;
        float cx = (cid + 0.5) / cols - 0.5 + sin(uv.y * 25.0 + ch * 6.0) * 0.008;
        vec2 hd = vec2(uv.x - cx, (uv.y - y0) * 0.8);
        float hr = 0.017;
        float hl = length(hd);
        float head = smoothstep(hr, hr * 0.85, hl);
        offs += -hd * 5.0 * head;
        rim = max(rim, smoothstep(hr * 0.6, hr, hl) * head);
        spec = max(spec, smoothstep(hr * 0.3, 0.0, length(hd - vec2(-0.35, 0.35) * hr)) * head);
        mask = max(mask, head);
        float above = uv.y - y0;
        if (above > 0.0 && above < 0.3) {
            float tg = above * 45.0;
            vec2 tf = vec2((uv.x - cx) * 45.0, fract(tg) - 0.5);
            float tr = max(0.32 * (1.0 - above / 0.3), 0.01);
            float td = smoothstep(tr, tr * 0.7, length(tf)) * step(0.4, hash21(vec2(cid, floor(tg))));
            offs += -tf / 45.0 * 4.0 * td;
            mask = max(mask, td);
        }
    }

    // ---- the street, through the glass or through the drops
    vec2 suv = uv + offs;
    vec3 col = street(suv, t, mask);

    // ---- neon sign high on the right: a hexagon (the proto's sign) seen through the rain, buzzing;
    // the inner hexagon has a bad tube that drops out now and then (2026-11-30, replaces a frame + arrow)
    float buzz = step(0.12 * neonFlicker, hash21(vec2(floor(t * 14.0), 1.0)));
    float hum = 0.88 + 0.12 * sin(t * 3.1);
    vec2 np = (suv - vec2(0.17, 0.17)) * vec2(1.0, 1.0);
    vec2 hq = abs(np);
    float hexO = max(hq.x * 0.8660254 + hq.y * 0.5, hq.y) - 0.085;        // flat-top hexagon, outer tube
    float hexI = max(hq.x * 0.8660254 + hq.y * 0.5, hq.y) - 0.05;         // inner tube
    float badSide = step(0.0, np.x) * step(0.0, np.y);                    // its upper-right part is the bad tube
    float bad = step(0.35 * neonFlicker + 0.05, hash21(vec2(floor(t * 9.0), 4.0)));
    float tube = min(abs(hexO), abs(hexI) + (badSide * (1.0 - bad)) * 10.0);
    float neon = (exp(-tube * mix(45.0, 160.0, mask)) * 0.9 + exp(-tube * 10.0) * 0.18) * buzz * hum;

    // noir grade: mostly desaturated, then the neon on top
    float lum = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(lum), col, 0.45) + neonColor * neon;

    // drops: dark edge, a small highlight
    col *= 1.0 - rim * 0.3;
    col += mask * 0.025;                                     // water gathers a little light
    col += vec3(0.9) * spec * 0.45;

    // ---- film grain + vignette
    col += (hash21(v_fragCoord + fract(t * 61.0) * 97.0) - 0.5) * grain * 0.1;
    col *= 1.0 - smoothstep(0.25, 0.55, length(uv)) * 0.55;

    fragColor = vec4(max(col, 0.0), 1.0);
}
