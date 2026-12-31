#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN — Transition T07 : Hex Wipe
//  Phase 1 (α 0.00→0.40): single hexagon expands from centre → full white
//  Hold    (α 0.40→0.60): screen stays white
//  Phase 3 (α 0.60→1.00): single hexagon expands revealing tex2,
//                          with 3 white concentric rings trailing inside
// ============================================================

in vec2 uv;

uniform sampler2D tex1;
uniform sampler2D tex2;
uniform float alpha;
uniform vec2  resolution;
uniform float iTime;

out vec4 fragColor;

// Hexagonal distance — distance to edge of unit hex centred at origin
float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, vec2(0.866025, 0.5)), p.y);
}

void main() {
    vec2 res = resolution;
    vec2 p   = (uv - 0.5) * vec2(res.x / res.y, 1.0);

    float hd   = hexDist(p);
    float maxR = 0.75;   // covers all screen corners in hex-distance space

    // ── Phase 1: white hex expands (α 0.00→0.40) ──────────────────────
    float t1    = smoothstep(0.00, 0.40, alpha);
    float wave1 = t1 * maxR;

    float inWhite = step(hd, wave1);
    float edge1   = exp(-abs(hd - wave1) * 55.0)
                  * smoothstep(0.50, 0.30, alpha);  // fades after phase 1

    // ── Phase 3: reveal hex expands (α 0.60→1.00) ──────────────────────
    float t3    = smoothstep(0.60, 1.00, alpha);
    float wave2 = t3 * maxR;

    float inReveal = step(hd, wave2);

    // 3 concentric white rings trailing inside the reveal edge — hard edges
    float ripple  = 0.0;
    float spacing = 0.14;
    float aa      = 1.5 / min(resolution.x, resolution.y);  // 1 pixel AA
    for (int i = 1; i <= 3; i++) {
        float fi        = float(i);
        float ringR     = wave2 - fi * spacing;
        float halfW     = 0.012 / fi;                        // half-width: thinner further back
        float bright    = 1.0 - (fi - 1.0) * 0.20;          // stays mostly white
        float dist      = abs(hd - ringR);
        float r = smoothstep(halfW + aa, halfW - aa, dist)   // hard inner edge
                * smoothstep(-aa, aa, dist)                  // hard outer edge (keep hollow)
                * step(0.0, ringR)
                * bright;
        ripple = max(ripple, r);
    }

    // Bright glow at the reveal edge itself
    float edge2 = exp(-abs(hd - wave2) * 60.0)
                * smoothstep(0.0, 0.08, t3)
                * smoothstep(1.0, 0.82, t3);

    // ── Compose ─────────────────────────────────────────────────────────
    vec3 colA  = texture(tex1, uv).rgb;
    vec3 colB  = texture(tex2, uv).rgb;
    vec3 white = vec3(1.0);

    vec3 col = mix(colA, white, inWhite);    // phase 1: cover with white
    col      = mix(col,  colB,  inReveal);   // phase 3: reveal tex2

    col = mix(col, white, clamp(edge1  * 1.6, 0.0, 1.0));
    col = mix(col, white, clamp(edge2  * 2.0, 0.0, 1.0));
    col = mix(col, white, clamp(ripple,        0.0, 1.0));

    fragColor = vec4(col, 1.0);
}
