#version 300 es
precision highp float;

// G05 CORRUPT (Corruption) - in and out of the Absolute Solver: blocks of image torn sideways, colour
// channels split, frozen frames, scanlines; the incoming image takes over block by block. 2026-11-30.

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

void main() {
    float a = alpha;
    float frame = floor(iTime * 24.0);
    float chaos = sin(3.14159 * a);                           // strongest in the middle
    // blocks: rows of random height, cut into random lengths
    float row = floor(uv.y * mix(12.0, 40.0, hash21(vec2(frame, 1.0))));
    float seg = floor(uv.x * mix(3.0, 9.0, hash21(vec2(row, frame))));
    float h = hash21(vec2(row, seg) + frame);
    vec2 p = uv;
    if (h > 1.0 - 0.6 * chaos) p.x += (hash21(vec2(row, frame + 3.0)) - 0.5) * 0.25 * chaos;   // torn sideways
    // which image this block shows: the incoming one takes over block by block
    bool showB = hash21(vec2(row, seg) + 17.0) < a * 1.15 - 0.05;
    float split = 0.012 * chaos * (h > 0.6 ? 2.5 : 1.0);
    vec3 col;
    if (showB) col = vec3(texture(tex2, p + vec2(split, 0.0)).r, texture(tex2, p).g, texture(tex2, p - vec2(split, 0.0)).b);
    else       col = vec3(texture(tex1, p + vec2(split, 0.0)).r, texture(tex1, p).g, texture(tex1, p - vec2(split, 0.0)).b);
    // corrupted blocks: inverted or blown-out now and then
    if (h > 0.985 - 0.04 * chaos) col = 1.0 - col;
    if (hash21(vec2(seg, row) + frame * 1.3) > 1.0 - 0.05 * chaos) col = vec3(dot(col, vec3(0.33)) * 1.6);
    // scanlines
    col *= 1.0 - 0.25 * chaos * step(0.5, fract(uv.y * resolution.y * 0.5));
    fragColor = vec4(col, 1.0);
}
