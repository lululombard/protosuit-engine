#version 300 es
precision highp float;

// ENA - FACE (v4, 2026-12-01) - ENA (Joel G), the Dream BBQ look
// Her face filling the screen, framed by her black hair: the angular face split in two personalities - left
// side cream with the hair's blue shadow over it (Meanie), right side red (Salesperson) - thin black cel lines
// only around the face, between the two halves, around the eyes and for the shut mouths.
// Geometry measured on a reference drawing (1080 px GIF); expressions and timing measured on the characters'
// introduction video (drawings held 3 frames at 24 fps = 8 drawings per second).
// She always looks to the right (white of both eyes on the left). No blinks.
// The mouth shows who talks:
//   Salesperson: a pointed cream wedge biting into the red side, alternating with her shut mouth, a straight
//                line rising from the split towards her ear
//   Meanie:      a red pill, or a red mouth with a slanted top and square teeth at the bottom (closed shapes outlined
//                in black, inside her side), alternating
//                with her shut mouth, a soft wavy line; while it is her turn her eye's top line slants down
//                towards the nose (annoyed), a little dash under it
// They talk in turns; mouth by itself (talkMode 0) or with the microphone (1). Boop: the other one cuts in.

uniform float iTime;
uniform vec2 iResolution;
uniform float iBoopTime;
uniform sampler2D iChannel0;  // audio: row 0 (v 0.25) = spectrum

uniform vec3  hairColor;
uniform vec3  blueColor;      // the hair's shadow on Meanie's side
uniform vec3  creamColor;
uniform vec3  redColor;
uniform vec3  lineColor;
uniform float faceSize;       // face unit on screen
uniform float faceY;          // vertical framing (face units)
uniform float talkMode;       // 0 = by itself, 1 = microphone
uniform float voiceGain;      // microphone sensitivity
uniform float turnTime;       // seconds per speaking turn
uniform float frameRate;      // drawings per second (8 = like the show)
uniform float frameRatePhase;        // ∫ frameRate dt, summed by the renderer (replaces iTime * frameRate: a change of frameRate never jumps)

in vec2 v_fragCoord;
out vec4 fragColor;

const float PI = 3.14159265;
float LW;   // line half width (face units)
float AAF;  // one pixel (face units)

float hash11(float x) { x = fract(x * 0.1031 + 0.37); x *= x + 33.33; x *= x + x; return fract(x); }

float sdPoly(vec2 p, vec2 v[12], int n) {
    float d = dot(p - v[0], p - v[0]);
    float s = 1.0;
    for (int i = 0; i < 12; i++) {
        if (i >= n) break;
        vec2 vi = v[i];
        vec2 vj = i == 0 ? v[n - 1] : v[i - 1];
        vec2 e = vj - vi, w = p - vi;
        vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
        d = min(d, dot(b, b));
        bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
        if (all(c) || all(not(c))) s *= -1.0;
    }
    return s * sqrt(d);
}
float sdPoly32(vec2 p, vec2 v[32], int n) {
    float d = dot(p - v[0], p - v[0]);
    float s = 1.0;
    for (int i = 0; i < 32; i++) {
        if (i >= n) break;
        vec2 vi = v[i];
        vec2 vj = i == 0 ? v[n - 1] : v[i - 1];
        vec2 e = vj - vi, w = p - vi;
        vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
        d = min(d, dot(b, b));
        bvec3 c = bvec3(p.y >= vi.y, p.y < vj.y, e.x * w.y > e.y * w.x);
        if (all(c) || all(not(c))) s *= -1.0;
    }
    return s * sqrt(d);
}
float sdTri(vec2 p, vec2 a, vec2 b, vec2 c) {
    vec2 v[12];
    v[0] = a; v[1] = b; v[2] = c;
    return sdPoly(p, v, 3);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a, ba = b - a;
    return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0));
}
float sdBox(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
float fillD(float d) { return smoothstep(AAF, -AAF, d); }
float line(float d) { return smoothstep(LW + AAF, LW - AAF, abs(d)); }

// the two shut mouths, drawn from the split outwards over a fraction len of their length (0..1)
float salesLine(vec2 F, float dLeft, float len) {
    if (len <= 0.0) return 1e9;
    vec2 a = vec2(-0.05, -0.32), b = vec2(0.66, -0.137);
    return sdSeg(F, a, mix(a, b, len)) + (dLeft < 0.0 ? 1.0 : 0.0);
}
float meanieLine(vec2 F, float dLeft, float len) {
    if (len <= 0.0 || F.x < -0.71 * len) return 1e9;
    vec2 L[12];
    L[0] = vec2(-0.71, -0.205); L[1] = vec2(-0.69, -0.189); L[2] = vec2(-0.63, -0.178); L[3] = vec2(-0.6, -0.173);
    L[4] = vec2(-0.54, -0.176); L[5] = vec2(-0.48, -0.202); L[6] = vec2(-0.42, -0.218); L[7] = vec2(-0.36, -0.237);
    L[8] = vec2(-0.3, -0.259); L[9] = vec2(-0.24, -0.277); L[10] = vec2(-0.18, -0.293); L[11] = vec2(0.0, -0.32);
    float d = 1e9;
    for (int k = 0; k < 11; k++) d = min(d, sdSeg(F, L[k], L[k + 1]));
    return d + (dLeft > 0.0 ? 1.0 : 0.0);
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv = (v_fragCoord - 0.5 * res) / res.y;
    float t = iTime;
    float fi = floor(frameRatePhase);          // drawing number (held frames)

    vec2 F = uv / faceSize + vec2(0.0, faceY);
    LW = 0.0022 / faceSize;
    AAF = 1.2 / res.y / faceSize;

    vec3 col = hairColor;
    if (abs(F.x) > 1.25 || abs(F.y) > 1.05) {
        fragColor = vec4(col * smoothstep(0.5, 0.485, length(uv)), 1.0);
        return;
    }

    // ---- who talks, which mouth drawing
    float bt = iBoopTime;
    bool cutIn = bt >= 0.0 && bt > 0.1 && bt < 2.6;
    float turnId = floor(t / turnTime);
    bool redTalks = hash11(turnId * 7.3) > 0.5;
    if (cutIn) redTalks = !redTalks;
    float ph = fract(t / turnTime);
    bool speaking = (ph > 0.04 && ph < 0.66) || cutIn;
    // when the other one takes the floor, the shut mouth slides across: it pulls back into the split on one
    // side and comes out of it on the other, in a few held drawings
    bool prevRed = hash11((turnId - 1.0) * 7.3) > 0.5;
    float since = ph * turnTime;
    // (first one pulls back completely, then the other comes out: 6 held drawings)
    float sw = (!cutIn && prevRed != redTalks && since < 0.75) ? floor(since / 0.75 * 6.0) / 6.0 + 1.0 / 6.0 : -1.0;
    if (sw > 0.0) speaking = false;
    float pick = hash11(fi * 3.7 + turnId);
    int mouth = speaking ? (pick < 0.35 ? 0 : (pick < 0.7 ? 1 : 2)) : 0;   // 0 shut, 1 / 2 open drawings
    if (talkMode > 0.5 && !cutIn) {
        float lv = 0.0;
        for (int i = 0; i < 6; i++) lv += texture(iChannel0, vec2(0.01 + 0.02 * float(i), 0.25)).r;
        lv = clamp(lv / 6.0 * voiceGain, 0.0, 1.0);
        mouth = lv < 0.25 ? 0 : (pick < 0.5 ? 1 : 2);
    }

    // ---- geometry (face units: reference pixels, origin at (400, 330) of the 3x crop, / 330, y up)
    vec2 P1 = vec2(-0.818, 0.970), P2 = vec2(-0.697, 0.697), P3 = vec2(0.030, 0.879), P4 = vec2(1.045, 0.515);
    vec2 P6 = vec2(0.879, -0.455), P7 = vec2(0.0, -0.970), P8 = vec2(-0.758, -0.576), P9 = vec2(-0.924, -0.364);
    vec2 P10 = vec2(-1.015, 0.364);
    vec2 B1 = vec2(-0.121, 0.0), B2 = vec2(0.006, -0.115), B3 = vec2(-0.021, -0.218), B5 = vec2(0.024, -0.652);
    vec2 v[12];
    v[0] = P1; v[1] = P2; v[2] = P3; v[3] = P4; v[4] = P6; v[5] = P7; v[6] = P8; v[7] = P9; v[8] = P10;
    float dFace = sdPoly(F, v, 9);
    v[0] = P1; v[1] = P2; v[2] = P3; v[3] = B1; v[4] = B2; v[5] = B3; v[6] = B5; v[7] = P7; v[8] = P8; v[9] = P9; v[10] = P10;
    float dLeft = sdPoly(F, v, 11);
    // ears (behind the face), with their inner line
    v[0] = vec2(1.015, 0.182); v[1] = vec2(1.136, -0.061); v[2] = vec2(1.055, -0.43); v[3] = vec2(0.909, -0.424);
    float dEarR = sdPoly(F, v, 4);
    v[0] = vec2(-1.094, 0.218); v[1] = vec2(-1.021, 0.2); v[2] = vec2(-0.994, 0.0); v[3] = vec2(-0.912, -0.436);
    v[4] = vec2(-1.158, -0.045); v[5] = vec2(-1.139, 0.091);
    float dEarL = sdPoly(F, v, 6);
    float earIn = min(min(sdSeg(F, vec2(-0.994, 0.003), vec2(-1.048, 0.0)), sdSeg(F, vec2(-1.048, 0.0), vec2(-1.067, -0.1))),
                      min(sdSeg(F, vec2(1.03, 0.045), vec2(1.06, 0.0)), sdSeg(F, vec2(1.06, 0.0), vec2(1.035, -0.05))));

    // ---- the mouth. Each open shape runs on past the split into its own colour, so it never shares an
    // edge with the split (a shared edge would leave a line in the middle of the mouth)
    float dSplit = dLeft;
    float mouthLine = 1e9;
    float meanieMouth = 1e9;      // Meanie's open mouth: a closed red shape outlined in black, inside her side
    if (redTalks) {
        if (mouth == 0) {
            // Salesperson, shut: a straight line from the split rising towards her ear
            mouthLine = salesLine(F, dLeft, 1.0);
        } else {
            // Salesperson talking: a pointed cream wedge biting into the red side
            float k = mouth == 1 ? 1.0 : 0.82;
            vec2 B5e = mix(B3, B5, 0.3 + 0.7 * k);
            vec2 mid = 0.5 * (B3 + B5e);
            vec2 tip = mid + (vec2(0.606, -0.106) - mid) * mix(0.55, 1.0, k);
            dSplit = min(dLeft, sdTri(F, B3 + (B3 - tip) * 0.35, tip, B5e + (B5e - tip) * 0.35));
        }
    } else {
        // Meanie's mouths, measured on the reference video (columns of the drawings, aligned on her eye and on
        // the line of the hair's shadow, then lowered to start at the junction, under the nose). They run on to
        // the split, where they join the red side.
        if (mouth == 0) {
            // shut: from the split (where Salesperson's line starts) it rises towards her ear, a little bump
            // near the end (grumpy)
            mouthLine = meanieLine(F, dLeft, 1.0);
        } else {
            vec2 w[32];
            int n;
            if (mouth == 1) {
                // her usual talking mouth: a half pill, round on the ear side, flat top, bottom sloping down
                w[0] = vec2(-0.715, -0.428); w[1] = vec2(-0.685, -0.374); w[2] = vec2(-0.655, -0.349); w[3] = vec2(-0.625, -0.334);
                w[4] = vec2(-0.595, -0.319); w[5] = vec2(-0.565, -0.309); w[6] = vec2(-0.535, -0.297); w[7] = vec2(-0.475, -0.289);
                w[8] = vec2(-0.415, -0.284); w[9] = vec2(-0.355, -0.289); w[10] = vec2(-0.296, -0.294); w[11] = vec2(-0.236, -0.309);
                w[12] = vec2(-0.176, -0.319); w[13] = vec2(0.15, -0.340); w[14] = vec2(0.15, -0.630); w[15] = vec2(-0.176, -0.621);
                w[16] = vec2(-0.296, -0.621); w[17] = vec2(-0.355, -0.611); w[18] = vec2(-0.415, -0.601); w[19] = vec2(-0.475, -0.586);
                w[20] = vec2(-0.535, -0.566); w[21] = vec2(-0.565, -0.556); w[22] = vec2(-0.595, -0.541); w[23] = vec2(-0.625, -0.529);
                w[24] = vec2(-0.655, -0.506); w[25] = vec2(-0.685, -0.481);
                n = 26;
            } else {
                // the slanted one with square teeth along its bottom (less often)
                w[0] = vec2(-0.668, -0.124); w[1] = vec2(-0.112, -0.276); w[2] = vec2(0.15, -0.340); w[3] = vec2(0.15, -0.670);
                w[4] = vec2(-0.112, -0.600);
                // teeth: three cream notches rising into the bottom edge (from right to left)
                w[5] = vec2(-0.2, -0.575); w[6] = vec2(-0.2, -0.510); w[7] = vec2(-0.28, -0.490); w[8] = vec2(-0.28, -0.555);
                w[9] = vec2(-0.37, -0.530); w[10] = vec2(-0.37, -0.465); w[11] = vec2(-0.45, -0.445); w[12] = vec2(-0.45, -0.510);
                w[13] = vec2(-0.55, -0.485); w[14] = vec2(-0.55, -0.420); w[15] = vec2(-0.63, -0.400); w[16] = vec2(-0.63, -0.465);
                w[17] = vec2(-0.847, -0.461);
                n = 18;
            }
            dSplit = max(dLeft, -sdPoly32(F, w, n));
        }
    }

    if (sw > 0.0) {
        dSplit = dLeft;
        float oldLen = max(0.0, 1.0 - 2.0 * sw), newLen = max(0.0, 2.0 * sw - 1.0);
        mouthLine = min(salesLine(F, dLeft, redTalks ? newLen : oldLen), meanieLine(F, dLeft, redTalks ? oldLen : newLen));
    }

    // ---- colours
    float shadowY = mix(0.227, 0.121, clamp((F.x + 1.015) / 0.894, 0.0, 1.0));
    vec3 leftC = F.y > shadowY ? blueColor : creamColor;
    col = mix(col, creamColor, fillD(dEarL));
    col = mix(col, redColor, fillD(dEarR));
    col = mix(col, lineColor, max(max(line(dEarL), line(dEarR)), line(earIn) * fillD(min(dEarL, dEarR) - LW)));
    float inFace = fillD(dFace);
    col = mix(col, dSplit < 0.0 ? leftC : redColor, inFace);
    col = mix(col, redColor, fillD(meanieMouth) * inFace);
    col = mix(col, lineColor, max(max(line(dSplit), line(mouthLine)), line(meanieMouth)) * inFace);

    // ---- eyes: white on the left, black on the right - both always look to the right
    if (F.y > 0.15 && F.y < 0.62) {
        // Meanie: her triangle eye with the little lower lid; on her turn the top line slants down to the nose
        bool annoyed = !redTalks;
        vec2 a = vec2(-0.894, annoyed ? 0.55 : 0.521), b = vec2(-0.136, annoyed ? 0.41 : 0.479), c = vec2(-0.561, 0.236);
        float dB = sdTri(F, a, b, c);
        float dW = F.x < -0.606 ? dB + LW * 2.0 : 1.0;
        dB = min(dB, sdTri(F, vec2(-0.785, 0.427), vec2(-0.794, 0.273), vec2(-0.648, 0.327)));
        float dash = annoyed ? sdSeg(F, vec2(-0.33, 0.29), vec2(-0.24, 0.315)) : 1e9;
        // Salesperson: her triangle eye
        float dB2 = sdTri(F, vec2(0.152, 0.303), vec2(0.5, 0.545), vec2(0.894, 0.318));
        float dW2 = F.x < 0.491 ? dB2 + LW * 2.0 : 1.0;
        col = mix(col, lineColor, max(fillD(min(dB, dB2)), line(dash)) * inFace);
        col = mix(col, vec3(1.0), fillD(min(dW, dW2)) * inFace);
    }
    col = mix(col, lineColor, line(dFace));

    col *= smoothstep(0.5, 0.485, length(uv));
    fragColor = vec4(col, 1.0);
}
