#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 04 : Galaxy of Dreams (v2, 2026-11-30)
//  The hexagon is a crystal window onto a dreamy spiral galaxy: two turbulent arms with dark dust
//  lanes and a glowing core, its own stars drifting slower than the ones outside (depth). Bevelled
//  crystal rim with a double lit frame and a little refraction. Outside: deep space with three
//  parallax star layers, faint nebula wisps, a breathing halo, cross glints on the hexagon's
//  corners, and now and then a shooting star. transition: 0 = flat hexagon (template), 1 = full.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;
uniform sampler2D uNoise;      // 256x256 random values (assets/images/noise256.png)

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform float speed;
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float intensity;
uniform vec3 colorB;
uniform vec3 colorC;
uniform float transition;
uniform float starDensity;
uniform float glow;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float hexSize;         // radius of the hexagon window

const float TAU = 6.28318530718;
const float PI  = 3.14159265359;

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float hash(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 47.53);
    return fract(p.x * p.y);
}
float vnoise(vec2 p) {
    vec2 i = floor(p); vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return texture(uNoise, (i + u + 0.5) / 256.0).r;
}
float fbm(vec2 p) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) {
        s += a * vnoise(p);
        p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3;
        a *= 0.5;
    }
    return s;
}

// one layer of stars: density = cells per unit, returns brightness (tinted later)
float stars(vec2 uv, float density, float time, float seed) {
    vec2 grid = uv * density;
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;
    float h = hash(cell + seed);
    if (h < 0.55) return 0.0;
    vec2 sPos = fract(vec2(h * 17.13, h * 31.71)) * 0.8 - 0.4;   // position derived from the same hash (one hash per cell)
    float dist = length(local - sPos);
    float sz = 0.02 + (h - 0.55) * 0.07;
    float twinkle = 0.55 + 0.45 * sin(time * (1.2 + h * 3.5) + h * TAU);
    return smoothstep(sz, 0.0, dist) * twinkle * (0.5 + h);
}

// the galaxy seen through the window (q: galaxy space, ~1 = edge of the window)
vec3 galaxy(vec2 q, float t) {
    float r = length(q);
    float a = atan(q.y, q.x);
    // two logarithmic spiral arms, slowly turning
    float spiral = 2.0 * a - 5.0 * log(r + 0.06) + t * 0.25;
    float arms = pow(0.5 + 0.5 * cos(spiral), 2.5);
    // turbulent clouds following the arms, and dark dust lanes
    vec2 sq = rot(r * 2.2 - t * 0.08) * q;
    float n  = fbm(sq * 3.2 + vec2(t * 0.03, 0.0));
    float n2 = fbm(sq * 6.0 - vec2(0.0, t * 0.02) + 11.0);
    float dens = arms * exp(-r * 1.7) * (0.35 + 1.1 * n);
    dens *= 1.0 - 0.65 * smoothstep(0.5, 0.72, n2) * smoothstep(0.1, 0.5, r);
    // colours: warm white core, arms from cyan to violet with turquoise clouds
    vec3 armCol = mix(hexColor, colorB, smoothstep(0.1, 0.9, r));
    armCol = mix(armCol, colorC, smoothstep(0.45, 0.8, n) * 0.6);
    vec3 col = armCol * dens * 2.0;
    col += vec3(1.0, 0.88, 0.95) * exp(-r * 9.0) * 1.1;            // the core
    col += mix(colorB, hexColor, 0.35) * exp(-r * 2.5) * 0.28;     // diffuse glow
    // the galaxy's own stars: dense and tiny, drifting slower than the outside ones (depth)
    col += vec3(0.9, 0.95, 1.0) * stars(q + vec2(t * 0.004, 0.0), 26.0, t, 3.0) * 0.8;
    // deep background inside the window
    col += colorB * 0.03 + fbm(q * 1.5 + 4.0) * colorC * 0.05;
    return col;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv  = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float t = speedPhase * 3.0;
    float T = clamp(transition, 0.0, 1.0);
    float aa = 1.5 / min(res.x, res.y);
    float S = hexSize;

    float angle = 0.5236 + rotSpeedPhase * TAU;
    vec2  p = rot(angle) * uv;
    float d = sdHexagon(p, S * 0.866);                       // S = circumradius-ish size of the window
    float mask = smoothstep(aa, -aa, d);

    // ---- outside: deep space, three parallax star layers, faint wisps
    vec3 col = bgColor;
    vec2 drift = vec2(iTime * 0.006, iTime * 0.002);
    float st = stars(uv + drift * 0.5, starDensity, iTime, 0.0)
             + stars(uv + drift * 1.6, starDensity * 2.6, iTime + 7.0, 5.0) * 0.5;   // near + far layers
    col += vec3(0.85, 0.9, 1.0) * st * intensity * T;
    float w = 0.65 * vnoise(uv * 2.2 + vec2(iTime * 0.01, 0.0)) + 0.35 * vnoise(uv * 4.7 - 3.0);   // 2 octaves are enough here
    col += mix(colorB, colorC, w) * smoothstep(0.45, 0.8, w) * 0.07 * intensity * T;

    // halo around the window, breathing
    float breathe = 0.85 + 0.15 * sin(iTime * 0.9);
    float halo = exp(-max(d, 0.0) / max(glow, 0.005)) * breathe;
    col += mix(hexColor, colorB, 0.45) * halo * 0.8 * T * (1.0 - mask);
    col += mix(hexColor, colorB, 0.6) * exp(-max(d, 0.0) * 6.0) * 0.1 * T;

    // cross glint on the corners (only the corner nearest to this pixel is evaluated)
    {
        float k = floor(atan(p.y, p.x) / (PI / 3.0) + 0.5);
        vec2 c = rot(-angle) * (vec2(cos(k * PI / 3.0), sin(k * PI / 3.0)) * S);
        vec2 dc = uv - c;
        if (dot(dc, dc) < 0.09) {
            float tw = 0.5 + 0.5 * sin(iTime * 1.7 + k * 2.1);
            float cross_ = exp(-abs(dc.x) * 260.0 - abs(dc.y) * 28.0) + exp(-abs(dc.y) * 260.0 - abs(dc.x) * 28.0);
            col += mix(hexColor, vec3(1.0), 0.5) * (cross_ * 0.5 + exp(-length(dc) * 90.0)) * tw * 0.6 * T;
        }
    }

    // a shooting star now and then
    float sp = 7.0;
    float sn = floor(iTime / sp);
    float sf = fract(iTime / sp) * sp;
    if (hash(vec2(sn, 2.0)) > 0.4 && sf < 0.8) {
        vec2 s0 = vec2(hash(vec2(sn, 5.0)) - 0.5, 0.3 + 0.15 * hash(vec2(sn, 6.0)));
        vec2 dir = normalize(vec2(1.0, -0.45 - 0.3 * hash(vec2(sn, 7.0))));
        vec2 head = s0 + dir * sf * 0.9;
        vec2 rel = uv - head;
        float along = dot(rel, -dir);
        float across = abs(rel.x * dir.y - rel.y * dir.x);
        float trail = step(0.0, along) * exp(-along * 9.0) * exp(-across * 500.0);
        col += vec3(1.0) * trail * (1.0 - sf / 0.8) * T;
    }

    // ---- inside: the galaxy through the crystal (slight refraction near the rim)
    if (d < 0.01) {
        float rimZone = smoothstep(-0.035, 0.0, d);
        vec2 q = rot(iTime * 0.02) * (p / (S * 0.95));
        q *= 1.0 - 0.05 * smoothstep(-0.018, 0.0, d);          // refraction at the edge
        vec3 inside = galaxy(q, t) * intensity;
        // bevelled crystal: facets lit from the top left, a double frame
        float a6 = floor((atan(p.y, p.x) + PI / 6.0) / (PI / 3.0));
        vec2 fn = rot(-angle) * vec2(cos(a6 * PI / 3.0), sin(a6 * PI / 3.0));   // facet normal on screen
        float lit = 0.5 + 0.5 * dot(fn, normalize(vec2(-0.5, 0.8)));
        float bevel = smoothstep(-0.018, 0.0, d);                                  // a thin bevel, not a band
        inside += mix(hexColor, vec3(1.0), 0.6) * bevel * bevel * (0.1 + 0.55 * lit) * 0.7;
        inside += mix(hexColor, vec3(1.0), 0.7) * (1.0 - smoothstep(0.0, 0.002, abs(d + 0.016))) * 0.25;   // inner filet
        inside = mix(mix(hexColor, vec3(1.0), 0.55), inside, smoothstep(0.0, 0.003, -d));   // bright outer edge
        inside = mix(hexColor * (0.9 + 0.1 * lit), inside, T);                              // template mode
        col = mix(col, inside, mask);
    }

    fragColor = vec4(col, 1.0);
}
