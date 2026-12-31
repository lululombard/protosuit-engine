#version 300 es
precision highp float;

// G06 HEX CONTINUUM - inside the base hexagon loop. The hexagon is the thread: both images are
// warped so that the old shader's hexagon and the new one's coincide, and that shared hexagon glides
// from where it was (position, size, rotation) to where the new shader draws it. The new world first
// appears inside the hexagon, then grows out of it in hexagonal rings, with a light front.
// fromHex / toHex = (x, y, circumradius, rotation) of each shader's hexagon, screen units centred on the
// middle (screen radius 0.5), rotation 0 = pointy top. Set by the renderer from transition_graph.anchors.
// 2026-11-30.

in vec2 uv;
uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform float iTime;
uniform vec4  fromHex;
uniform vec4  toHex;
out vec4 fragColor;

const float PI = 3.14159265;

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// pointy-top hexagon distance, 1.0 on the outline, for a circumradius of 1
float hexN(vec2 p) {
    p = abs(p);
    return max(p.x * 1.1547005, p.x * 0.5773503 + p.y);
}

float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
               mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}

// shortest signed angle from a to b, modulo the hexagon's 60 degree symmetry (no needless spinning)
float hexTurn(float a, float b) {
    float d = mod(b - a + PI / 6.0, PI / 3.0) - PI / 6.0;
    return d;
}

vec3 sampleIn(sampler2D t, vec2 p) {
    vec2 q = p + 0.5;
    if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) return vec3(0.0);
    return texture(t, q).rgb;
}

void main() {
    vec2 p = uv - 0.5;

    // the shared hexagon H glides from A (old) to B (new); size is interpolated in log space
    float m = smoothstep(0.05, 0.85, alpha);
    m = m * m * (3.0 - 2.0 * m);
    vec2  hc = mix(fromHex.xy, toHex.xy, m);
    float hr = exp(mix(log(max(fromHex.z, 0.01)), log(max(toHex.z, 0.01)), m));
    float turn = hexTurn(fromHex.w, toHex.w);
    float hrot = fromHex.w + turn * m;

    // local hexagon frame: H -> unit hexagon
    vec2 lp = rot(-hrot) * (p - hc) / hr;

    // each image is placed so that its own hexagon sits on H. The warp is full on and around the hexagon
    // and fades out towards the edge of the screen, which stays put: no image ever shrinks away and leaves
    // black around it, the space around the hexagon stretches like a lens instead.
    float dn = hexN(lp);
    float near = exp(-max(dn - 1.0, 0.0) * hr * 9.0);
    vec2 p1 = mix(p, fromHex.xy + rot(fromHex.w) * lp * fromHex.z, near);
    vec2 p2 = mix(p, toHex.xy   + rot(fromHex.w + turn) * lp * toHex.z, near);

    // growth front, in hexagon units: inside the hexagon first, then outward rings (accelerating, like a dive)
    float rmax = (0.5 + length(hc)) / (hr * 0.866) + 0.6;
    float g = (exp(alpha * 2.2) - 1.0) / (exp(2.2) - 1.0);
    float front = mix(-0.35, rmax, g);
    // organic edge: noise in the hexagon's frame so the shape is kept
    float wob = (vnoise(lp * 2.2 + iTime * 0.7) - 0.5) * 0.35;
    float d = dn + wob - front;                     // < 0 : new image
    float w = 0.12 + 0.05 * front;                  // soft edge, widening as the front grows
    float k = 1.0 - smoothstep(-w, w, d);

    // the front pushes the pixels outward a little: the new world inflates out of the hexagon
    float bump = exp(-d * d / (w * w * 1.5));
    vec2 dir = normalize(lp + 1e-5);
    vec2 push = rot(hrot) * dir * bump * 0.035;
    vec3 a1 = sampleIn(tex1, p1 + push * 1.4);
    vec3 a2 = sampleIn(tex2, p2 - push);

    vec3 col = mix(a1, a2, k);

    // light along the front, coloured by both images, hexagonal so it reads as the hexagon outline growing
    vec3 tint = normalize(max(a1 + a2, vec3(0.02))) * 0.6 + 0.4;
    float rim = exp(-d * d / (0.0025 + w * w * 0.08)) * (1.0 - smoothstep(0.75, 1.0, alpha));
    col += tint * rim * 0.55;
    // the hexagon outline itself flashes faintly while it travels
    float edge = exp(-pow((dn - 1.0) * hr * 140.0, 2.0)) * sin(alpha * PI);
    col += tint * edge * 0.35;

    fragColor = vec4(col, 1.0);
}
