#version 300 es
precision highp float;

uniform float iTime;
uniform vec2  iResolution;
uniform sampler2D uLogo;
uniform float speed;
uniform float speedPhase;            // ∫ speed dt, summed by the renderer (replaces iTime * speed: a change of speed never jumps)
uniform float logoSize;   // disc radius in UV units (0.05 – 0.30)
uniform vec3 logoTint;    // Recolors uLogo; white (1,1,1) = original image colors untouched

in  vec2 v_fragCoord;
out vec4 fragColor;

// Recolors a sampled image by its luminance so black/white source art stays
// visible under any tint. Left as original colors when tint is white (default).
vec3 applyImageTint(vec3 rgb, vec3 tint) {
    float luma = dot(rgb, vec3(0.299, 0.587, 0.114));
    float isTinted = step(0.02, distance(tint, vec3(1.0)));
    return mix(rgb, luma * tint, isTinted);
}

void main() {
    vec2 uv = v_fragCoord / iResolution;
    vec2 p  = uv - 0.5;   // centred, -0.5 → +0.5

    float discR  = logoSize;
    float maxOff = 0.5 - discR - 0.01;   // disc stays inside circle

    // Triangle-wave bounce.
    // X and Y use frequencies at golden-ratio ratio (irrational) so the path
    // never repeats, while both component speeds are constant — total speed fixed.
    float t    = speedPhase;
    float rawX = abs(mod(t * 0.2000,        2.0) - 1.0);
    float rawY = abs(mod(t * 0.1236 + 0.7,  2.0) - 1.0);  // 0.2 / phi
    vec2 logoPos = (vec2(rawX, rawY) * 2.0 - 1.0) * maxOff;

    // Bounce flash
    float bX = max(smoothstep(0.06, 0.0, rawX), smoothstep(0.94, 1.0, rawX));
    float bY = max(smoothstep(0.06, 0.0, rawY), smoothstep(0.94, 1.0, rawY));
    float bounce = max(bX, bY);

    // --- Disc-approximated logo rendering ---
    // Image is scaled to fill the disc — collision and render use the same radius.
    // Works with any image regardless of internal padding.
    vec2  localVec  = p - logoPos;
    float localDist = length(localVec);

    // Map disc to image UV (disc fills the full [0,1]² image square)
    vec2 imgUV = localVec / discR * 0.5 + 0.5;

    bool inDisc  = localDist <= discR;
    bool inImage = imgUV.x >= 0.0 && imgUV.x <= 1.0 &&
                   imgUV.y >= 0.0 && imgUV.y <= 1.0;

    vec4 logo = (inDisc && inImage) ? texture(uLogo, imgUV) : vec4(0.0);

    // Background: black + subtle bounce flash
    vec3 bg  = vec3(bounce * 0.06);
    vec3 col = mix(bg, applyImageTint(logo.rgb, logoTint), logo.a);

    // Circular display mask
    col *= 1.0 - smoothstep(0.465, 0.500, length(p));

    fragColor = vec4(col, 1.0);
}
