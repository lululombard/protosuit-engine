#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 09 : Hex Corridor (v2, 2026-11-29)
//  v2: panelled walls with seams, two light strips per face with pulses racing towards you,
//  crisp anti-aliased corners, tinted fog, a glowing light at the end; the cube gets lit edges
//  and a halo. Same uniforms, same 2D -> 3D transition.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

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
uniform float fov;
uniform float transition;
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
#define BG_COLOR    bgColor
#define HEX_COLOR   hexColor
#define SPEED       speed
#define INTENSITY   intensity
#define COLOR_B     colorB
#define COLOR_C     colorC
#define FOV         fov
#define TRANSITION  transition
#define ROT_SPEED   rotSpeed

// --- Paramètres fixes ---
#define SIZE        0.38
#define ROT_OFFSET  0.5236
#define CUBE_SIZE   0.15
#define CUBE_DIST   2.8
#define EDGE_WIDTH  0.12
#define FOG_DIST    3.2

// ============================================================

const float TAU     = 6.28318530718;
const float PI3     = 1.04719755120;
const vec3  ISO_AX  = vec3(0.57735026919, 0.57735026919, 0.57735026919);

const vec2 DIR_A = vec2(-0.5,      0.866025);
const vec2 DIR_B = vec2(-0.5,     -0.866025);
const vec2 DIR_C = vec2( 1.0,      0.0     );

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}

vec2 rot2D(vec2 p, float a) {
    float c = cos(a), s = sin(a);
    return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
}

mat3 rotAxis(vec3 n, float a) {
    float c = cos(a), s = sin(a), t = 1.0 - c;
    return mat3(
        c+n.x*n.x*t,     n.x*n.y*t+n.z*s, n.x*n.z*t-n.y*s,
        n.x*n.y*t-n.z*s, c+n.y*n.y*t,     n.y*n.z*t+n.x*s,
        n.x*n.z*t+n.y*s, n.y*n.z*t-n.x*s, c+n.z*n.z*t
    );
}

float rayBox(vec3 ro, vec3 rd, float s, out vec3 nrm) {
    vec3 t1   = (-s - ro) / rd;
    vec3 t2   = ( s - ro) / rd;
    vec3 tN   = min(t1, t2);
    vec3 tF   = max(t1, t2);
    float near = max(max(tN.x, tN.y), tN.z);
    float far  = min(min(tF.x, tF.y), tF.z);
    if (near > far || far < 0.0) { nrm = vec3(0.0); return -1.0; }
    float tHit = (near >= 0.0) ? near : far;
    vec3  tRef = (near >= 0.0) ? tN   : tF;
    if      (tRef.x >= tRef.y && tRef.x >= tRef.z) nrm = vec3(-sign(rd.x), 0.0, 0.0);
    else if (tRef.y >= tRef.z)                      nrm = vec3(0.0, -sign(rd.y), 0.0);
    else                                            nrm = vec3(0.0, 0.0, -sign(rd.z));
    return tHit;
}

vec3 cubeSplit2D(vec2 p, float r, float split) {
    float aa = 1.5 / min(iResolution.x, iResolution.y);
    vec3 col = BG_COLOR;
    float mask;
    vec2 q;

    vec3 colA = HEX_COLOR;
    vec3 colB = COLOR_B;
    vec3 colC = COLOR_C;

    q = p - DIR_A * split;
    if (dot(q, DIR_A) >= dot(q, DIR_B) && dot(q, DIR_A) >= dot(q, DIR_C)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, r));
        col  = mix(col, colA, mask);
    }
    q = p - DIR_B * split;
    if (dot(q, DIR_B) >= dot(q, DIR_A) && dot(q, DIR_B) >= dot(q, DIR_C)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, r));
        col  = mix(col, colB, mask);
    }
    q = p - DIR_C * split;
    if (dot(q, DIR_C) >= dot(q, DIR_A) && dot(q, DIR_C) >= dot(q, DIR_B)) {
        mask = smoothstep(aa, -aa, sdHexagon(q, r));
        col  = mix(col, colC, mask);
    }
    return col;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv  = (v_fragCoord - 0.5 * res) / min(res.x, res.y);
    float aa = 1.5 / min(res.x, res.y);
    float T  = clamp(TRANSITION, 0.0, 1.0);

    float angle = ROT_OFFSET + rotSpeedPhase * TAU;

    vec2  p2   = rot2D(uv, angle);
    float hexR = SIZE * 0.38;

    float t1      = smoothstep(0.0, 0.45, T);
    float maxSplit = hexR * 1.1;
    float split    = t1 * maxSplit;

    vec3 cubeCol2D = cubeSplit2D(p2, hexR, split);

    float t2 = smoothstep(0.45, 1.0, T);

    float camZ = speedPhase;
    vec3  ro   = vec3(0.0, 0.0, camZ);
    vec3  rd   = normalize(vec3(uv, FOV));

    float rayAngle = atan(rd.y, rd.x);
    float relAngle = rayAngle - angle;
    relAngle -= TAU * floor(relAngle / TAU + 0.5);
    float kf        = floor(relAngle / PI3 + 0.5);
    float faceAngle = angle + kf * PI3;
    vec2  n         = vec2(cos(faceAngle), sin(faceAngle));
    float denom     = dot(n, rd.xy);
    float tWall     = denom > 1e-4 ? SIZE / denom : 1e10;

    mat3 cubeR    = rotAxis(ISO_AX, angle);
    mat3 cubeRinv = transpose(cubeR);

    vec3 cubeCenter = vec3(0.0, 0.0, camZ + CUBE_DIST);
    vec3 roCube     = cubeRinv * (ro - cubeCenter);
    vec3 rdCube     = cubeRinv * rd;

    vec3  cubeNrm;
    float tCube = rayBox(roCube, rdCube, CUBE_SIZE, cubeNrm);

    bool hitCube = tCube > 0.0 && tCube < tWall;

    vec3 scene3D = BG_COLOR;

    if (hitCube) {
        vec3 wNrm = cubeR * cubeNrm;

        vec3 faceCol;
        if      (abs(cubeNrm.y) > 0.5) faceCol = HEX_COLOR;
        else if (abs(cubeNrm.x) > 0.5) faceCol = COLOR_B;
        else                            faceCol = mix(HEX_COLOR, COLOR_B, 0.5) * 0.5;

        vec3 keyDir  = normalize(vec3(-0.3,  1.5, -0.5));
        vec3 fillDir = normalize(vec3( 1.5,  0.3,  1.0));
        float lit = 0.50
                  + 0.55 * max(dot(wNrm, keyDir ), 0.0)
                  + 0.30 * max(dot(wNrm, fillDir), 0.0);
        faceCol *= clamp(lit, 0.0, 1.5);
        // lit edges: where the second largest local coordinate also reaches the cube's surface
        vec3 lp = abs(roCube + tCube * rdCube);
        float second = max(min(lp.x, lp.y), min(max(lp.x, lp.y), lp.z));
        float edge = 1.0 - smoothstep(0.0, CUBE_SIZE * 0.07, CUBE_SIZE - second);
        faceCol = mix(faceCol, mix(COLOR_C, vec3(1.0), 0.4) * 1.4, edge);
        scene3D = mix(BG_COLOR, faceCol, exp(-tCube / FOG_DIST));

    } else if (denom > 1e-4) {
        vec3  hit   = ro + tWall * rd;
        vec2  tang  = vec2(-n.y, n.x);
        float wallU = dot(hit.xy - n * SIZE, tang);
        float wallV = hit.z;
        float halfW = SIZE * 0.57735;

        float uN  = wallU / halfW;                         // -1..1 across the face
        float fwU = fwidth(uN);
        float vv  = wallV / 0.6;                           // one panel every 0.6
        float fv  = fract(vv);
        float fwVv = fwidth(vv);
        float fine = smoothstep(0.8, 0.3, fwVv);           // fade seams finer than a pixel (far away)

        float fg = mod(kf, 3.0);
        vec3 edgeCol;
        if      (fg < 0.5) edgeCol = HEX_COLOR;
        else if (fg < 1.5) edgeCol = COLOR_B;
        else               edgeCol = mix(HEX_COLOR, COLOR_B, 0.6);

        // corners of the hexagon: crisp lit seams (the original edge glow, anti-aliased)
        float corner = 1.0 - smoothstep(0.0, max(EDGE_WIDTH * 0.45, fwU * 1.5), 1.0 - abs(uN));
        float cornerHalo = smoothstep(1.0 - EDGE_WIDTH * 1.5, 1.0, abs(uN));
        // panel seams across the corridor
        float ring = (1.0 - smoothstep(0.0, max(0.03, fwVv * 1.5), min(fv, 1.0 - fv))) * fine;
        // two light strips per face, pulses racing towards the camera
        float strip = (1.0 - smoothstep(0.0, max(0.025, fwU * 1.5), abs(abs(uN) - 0.5))) * fine;
        float side  = uN > 0.0 ? 1.0 : 0.0;
        float pp    = fract((wallV + speedPhase * 3.0) / 2.4 + kf * 0.37 + side * 0.5);
        float pulse = pow(pp, 14.0) + 0.09 * pow(pp, 3.0);
        // the original breathing band, kept
        float zPhase = fract(wallV / 0.6);
        float band   = pow(max(0.0, cos(zPhase * TAU)), 8.0) * 0.12;

        float diffuse = dot(n, normalize(vec2(-0.5, 0.866))) * 0.12 + 0.05;
        vec3 wCol = BG_COLOR;
        wCol += diffuse * edgeCol;
        wCol += edgeCol * (corner * 1.6 + cornerHalo * 0.35);
        wCol += edgeCol * ring * 0.35;
        wCol += mix(edgeCol, vec3(1.0), 0.35) * strip * (0.1 + 1.6 * pulse);
        wCol += band * mix(edgeCol, vec3(1.0), 0.3);
        vec3 fogCol = BG_COLOR + mix(HEX_COLOR, COLOR_B, 0.5) * 0.05;
        scene3D = mix(fogCol, wCol, exp(-tWall / FOG_DIST)) * INTENSITY;
    }

    // light at the end of the corridor, and a halo around the cube (closest approach of the ray)
    float rr = length(uv);
    scene3D += mix(HEX_COLOR, COLOR_B, 0.5) * exp(-rr * 9.0) * 0.18 * INTENSITY;
    vec3  toC  = cubeCenter - ro;
    float dRay = length(toC - rd * dot(toC, rd));
    scene3D += mix(COLOR_C, HEX_COLOR, 0.5) * exp(-dRay * 14.0) * 0.22 * (hitCube ? 0.3 : 1.0) * INTENSITY;

    vec3 col = mix(cubeCol2D, scene3D, t2);
    fragColor = vec4(col, 1.0);
}
