#version 300 es
precision highp float;

// G03 HEX FLIP (Pavage) - between loops: the screen breaks into hexagonal tiles that flip from the centre to
// the edge; in each tile the old image shrinks away and the new one unfolds, with a bright rim. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform vec2  resolution;
uniform float iTime;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
vec4 hexCoords(vec2 p) {
    const vec2 s = vec2(1.0, 1.7320508);
    vec4 hC = floor(vec4(p, p - vec2(0.5, 1.0)) / s.xyxy) + 0.5;
    vec4 h = vec4(p - hC.xy * s, p - (hC.zw + 0.5) * s);
    return dot(h.xy, h.xy) < dot(h.zw, h.zw) ? vec4(h.xy, hC.xy) : vec4(h.zw, hC.zw + 0.5);
}
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.5, 0.8660254)), p.x);
}

void main() {
    float N = 9.0;                                           // tiles across the screen
    vec2 p = (uv - 0.5) * N;
    vec4 hx = hexCoords(p);
    vec2 local = hx.xy;
    vec2 cellC = hx.zw * vec2(1.0, 1.7320508);               // tile centre (tile units)
    vec2 cuv = cellC / N + 0.5;                              // tile centre (uv)
    // delay: centre first, a little randomness
    float delay = length(cellC) / (N * 0.75) * 0.55 + hash21(hx.zw) * 0.12;
    float s = clamp((alpha - delay) / 0.33, 0.0, 1.0);
    float h = hexDist(local);                                // 0.5 = tile edge
    vec3 col = vec3(0.0);
    if (s < 0.5) {                                           // the old image shrinks into its tile
        float k = 1.0 - s * 2.0;
        float rad = 0.5 * k;
        if (h < rad) col = texture(tex1, cuv + (uv - cuv) / max(k, 0.02)).rgb;
        col += vec3(1.0) * (1.0 - smoothstep(0.0, 0.04, abs(h - rad))) * (1.0 - k) * 0.8;
    } else {                                                 // the new image unfolds
        float k = (s - 0.5) * 2.0;
        float rad = 0.5 * k;
        if (h < rad) col = texture(tex2, cuv + (uv - cuv) / max(k, 0.02)).rgb;
        col += vec3(1.0) * (1.0 - smoothstep(0.0, 0.04, abs(h - rad))) * (1.0 - k) * 0.8;
    }
    if (s >= 1.0) col = texture(tex2, uv).rgb;
    if (s <= 0.0) col = texture(tex1, uv).rgb;
    fragColor = vec4(col, 1.0);
}
