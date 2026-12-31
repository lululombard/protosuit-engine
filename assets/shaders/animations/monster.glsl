#version 300 es
precision highp float;

// Monster v2 (2026-11-30) - the fractal tunnel of butadiene's "Monster" (shadertoy WtKSzt), rebuilt so it
// runs at full resolution at 60 fps. The original raymarches a 3D fractal (66 steps per pixel), only
// affordable at 1/3 resolution on the Pi. Here the tunnel is mapped in 2D (angle, depth = 1/radius):
// the same 6-fold symmetric, twisting walls, carved by the same kind of fold fractal (abs / rotate,
// per depth cell), with the same green light rings running down the tunnel. Three depth layers give
// the spiky relief. One pass per pixel, no marching. Same uniforms as the original.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;

uniform float speed;           // movement speed (1)
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float rotationSpeed;   // rotation / twist speed (1)
uniform float rotationSpeedPhase;    // ∫ rotationSpeed dt, summed by the renderer (replaces iTime * rotationSpeed: a change of rotationSpeed never jumps)
uniform float iterations;      // fractal folds (4)
uniform vec3 tunnelColor;      // walls (cyan)
uniform vec3 glowColor;        // light rings (green)
uniform float glowIntensity;   // light rings intensity (3)
uniform float brightness;      // overall (1)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
const float SECT = PI / 3.0;     // 6-fold

mat2 rotm(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }

// fold fractal on the unrolled wall: returns distance to the carved shape
float wall(vec2 q, float zid, float tr, int n) {
    mat2 m = rotm(1.0 + zid + 0.1 * tr);
    for (int i = 0; i < 8; i++) {
        if (i >= n) break;
        q = abs(q) - 0.3;
        q = m * q;
    }
    vec2 b = abs(q) - 0.3;
    float box = length(max(b, 0.0)) + min(max(b.x, b.y), 0.0);
    return box;                          // angular shards (the cubes of the original)
}

void main() {
    vec2 p = (v_fragCoord - 0.5 * iResolution.xy) / iResolution.y * 2.0;
    float r = length(p);
    float tr = rotationSpeedPhase;
    float tz = speedPhase;
    int n = int(iterations);
    float boop = iBoopTime >= 0.0 ? exp(-iBoopTime * 2.5) : 0.0;

    float a0 = atan(p.y, p.x) + tr;
    // behind the shards: wide green light bands running down the tunnel
    float zb = 0.5 / max(r, 1e-3) + tz;
    float eb = abs(fract(zb * 0.9 - tz * 1.2) - 0.5);
    vec3 col = glowColor * glowIntensity * 0.12 * clamp(0.06 / (eb + 0.03), 0.0, 2.0) * smoothstep(0.05, 0.6, r);
    // three walls at different depths: far first, near one on top (parallax relief)
    for (int L = 2; L >= 0; L--) {
        float fl = float(L);
        float rad = 0.5 + fl * 0.3;                          // tunnel radius of this layer
        float z = rad / max(r, 1e-3) + tz * (1.0 + fl * 0.15) + fl * 2.3;
        // twist along the depth, like the original rot(p.xy, p.z)
        float a = a0 + z * rotationSpeed * 0.5 + fl * 0.4;
        // 6-fold polar repeat
        float as = mod(a, SECT) - SECT * 0.5;
        const float k = 0.7;
        float zid = floor(z * k);
        // many spikes around, stretched along the radius (as walls near the camera are)
        vec2 q = vec2(as * 3.4, (fract(z * k) - 0.5) * 1.9);
        q = rotm(0.3 * zid + 0.05 * tr) * q;
        // shard thickness breathes slowly, as the original goes through dense and sparse phases
        float d = wall(q, zid, tr, n) + 0.11 + 0.06 * sin(speedPhase * 0.35 + fl);
        float fw = fwidth(d) + 1e-4;
        float fill = smoothstep(fw, -fw, d);
        // glancing light: bright where the surface is close to its edge, like the original's step count
        float rim = exp(d * 4.0);                            // d < 0 inside: 1 at the edge, darker deeper
        float fog = smoothstep(0.0, 0.45, r);
        // dark green bodies, bright cyan edges
        vec3 c = glowColor * 0.3 * (1.0 - rim) + tunnelColor * 1.4 * rim * rim;
        // green light bands sweeping over the walls (the original's em = 0.01 / z, wide and soft)
        float zr = abs(fract(z * 0.9 - tz * 1.2) - 0.5);
        float em = clamp(0.05 / (zr + 0.02), 0.0, 2.5);
        c += glowColor * glowIntensity * em * 0.3 * (0.6 + rim);
        c = min(c, vec3(1.2)) * fog * (1.0 - fl * 0.2);
        col = mix(col, c, fill);
    }
    col += glowColor * boop * 0.4 * smoothstep(0.6, 0.0, r);
    col = clamp(col, 0.0, 1.0) * brightness;
    fragColor = vec4(col, 1.0);
}
