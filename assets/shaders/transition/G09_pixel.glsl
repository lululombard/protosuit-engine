#version 300 es
precision highp float;

// G09 PIXEL - games loop. Like an old console changing level: the old image falls apart into
// bigger and bigger pixels with fewer colours, the pixels swap one by one, and the new image sharpens
// back. 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform float iTime;
out vec4 fragColor;

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}

vec3 quant(vec3 c, float lv) { return lv > 63.0 ? c : floor(c * lv + 0.5) / lv; }

void main() {
    float h = sin(alpha * 3.14159265);                 // 0 -> 1 -> 0
    // pixel size: from 1 screen pixel to 1/14 of the screen, in steps (consoles have no in-between)
    float steps = floor(h * 6.0 + 0.5) / 6.0;
    float cells = mix(720.0, 14.0, pow(steps, 0.55));
    vec2 cell = floor(uv * cells);
    vec2 cuv = (cell + 0.5) / cells;
    if (steps < 0.01) cuv = uv;
    // every pixel switches at its own moment around the middle
    float swapAt = 0.38 + hash21(cell + floor(cells)) * 0.24;
    bool isNew = alpha > swapAt;
    vec3 col = isNew ? texture(tex2, cuv).rgb : texture(tex1, cuv).rgb;
    // fewer colours while pixelated
    col = quant(col, mix(64.0, 4.0, steps));
    // thin dark grid between big pixels, like a CRT/LCD
    vec2 f = fract(uv * cells);
    float grid = step(0.08, f.x) * step(0.08, f.y);
    col *= mix(1.0, mix(0.55, 1.0, grid), step(0.3, steps));
    fragColor = vec4(col, 1.0);
}
