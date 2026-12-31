#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 10 : Cube Orbital (v2, 2026-11-29)
//  Full look preserved — only pulse/outline changed to screen-space
//  v2: hex pillars intersected as 3 slabs + top/bottom (like a box) instead of a 6-plane loop
//  (29 -> 60 fps on the Pi 5), lit cube edges, glowing orbs on the pillar tops and pools of their
//  colour on the floor.
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform vec3 bgColor;
uniform vec3 hexColor;
uniform vec3 colorB;
uniform vec3 colorC;
uniform vec3 colorD;
uniform float intensity;
uniform float camSpeed;
uniform float camSpeedPhase;         // ∫ camSpeed dt, summed by the renderer (replaces iTime * camSpeed: a change of camSpeed never jumps)
uniform vec3 groundBase;
uniform float pulsePeriod;
uniform float pulsePeriodCycles;     // ∫ dt / pulsePeriod, summed by the renderer (replaces iTime / pulsePeriod: a change of pulsePeriod never jumps)
uniform vec3 pulseCol;
#define ROT_SPEED   rotSpeed
#define BG_COLOR    bgColor
#define HEX_COLOR   hexColor
#define COLOR_B     colorB
#define COLOR_C     colorC
#define COLOR_D     colorD
#define INTENSITY   intensity
#define CAM_SPEED   camSpeed
#define GROUND_BASE groundBase
#define PULSE_PERIOD pulsePeriod
#define PULSE_COL   pulseCol

// --- Paramètres fixes ---
#define SIZE        0.13
#define ROT_OFFSET  0.0
#define CAM_DIST    0.80
#define CAM_HEIGHT  0.42
#define FOV_SCALE   1.25
#define CUBE_HEIGHT 0.28
#define BOB_AMP     0.012
#define BOB_SPEED   0.27
#define PILLAR_DIST    0.46
#define PILLAR_HEIGHT  0.28
#define PILLAR_R       0.045
#define OUTLINE_WIDTH  0.012
#define HEX_SCALE    5.5
#define PULSE_DUR     1.4
#define PULSE_RINGS   4.0

// ============================================================

const float TAU    = 6.28318530718;
const float PI3    = 1.04719755120;
const vec3  ISO_AX = vec3(0.57735026919, 0.57735026919, 0.57735026919);

float sdHexagon(vec2 p, float r) {
    const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
    p = abs(p);
    p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
    p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
    return length(p) * sign(p.y);
}

vec2 hexTile(vec2 p, float r) {
    vec2 per = vec2(r * 3.46410, r * 2.0);
    vec2 hp  = per * 0.5;
    vec2 a   = mod(p, per) - hp;
    vec2 b   = mod(p - hp, per) - hp;
    return dot(a, a) < dot(b, b) ? a : b;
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
    vec3  t1   = (-s - ro) / rd;
    vec3  t2   = ( s - ro) / rd;
    vec3  tN   = min(t1, t2);
    vec3  tF   = max(t1, t2);
    float near = max(max(tN.x, tN.y), tN.z);
    float far  = min(min(tF.x, tF.y), tF.z);
    if (near > far || far < 0.0) { nrm = vec3(0.0); return -1.0; }
    float tHit = near >= 0.0 ? near : far;
    vec3  tRef = near >= 0.0 ? tN   : tF;
    if      (tRef.x >= tRef.y && tRef.x >= tRef.z) nrm = vec3(-sign(rd.x), 0.0, 0.0);
    else if (tRef.y >= tRef.z)                      nrm = vec3(0.0, -sign(rd.y), 0.0);
    else                                            nrm = vec3(0.0, 0.0, -sign(rd.z));
    return tHit;
}

// Hexagonal prism = 3 pairs of parallel faces + top and bottom: intersected like a box (slabs).
float rayHexPillar(vec3 ro, vec3 rd, vec2 ctr, float r, float h, out vec3 nrm) {
    nrm = vec3(0.0);
    // quick rejection: the ray (seen from above) passes further than the pillar's circumradius
    vec2  c2 = ctr - ro.xz;
    float dd = dot(rd.xz, rd.xz);
    vec2  cl = c2 - rd.xz * (dot(c2, rd.xz) / max(dd, 1e-8));
    if (dot(cl, cl) > r * r * 1.34) return -1.0;
    vec3 o = ro - vec3(ctr.x, 0.0, ctr.y);
    float tN = -1e9, tF = 1e9;
    vec3 nN = vec3(0.0);
    const vec2 NV[3] = vec2[3](vec2(1.0, 0.0), vec2(0.5, 0.8660254), vec2(-0.5, 0.8660254));
    for (int k = 0; k < 3; k++) {
        vec2  nv  = NV[k];
        float oc  = dot(o.xz, nv);
        float dc  = dot(rd.xz, nv);
        float inv = 1.0 / (abs(dc) > 1e-7 ? dc : 1e-7);
        float ta = (-r - oc) * inv, tb = (r - oc) * inv;
        float t0 = min(ta, tb), t1 = max(ta, tb);
        if (t0 > tN) { tN = t0; nN = -sign(dc) * vec3(nv.x, 0.0, nv.y); }
        tF = min(tF, t1);
    }
    float invY = 1.0 / (abs(rd.y) > 1e-7 ? rd.y : 1e-7);
    float ya = -o.y * invY, yb = (h - o.y) * invY;
    float y0 = min(ya, yb), y1 = max(ya, yb);
    if (y0 > tN) { tN = y0; nN = vec3(0.0, -sign(rd.y), 0.0); }
    tF = min(tF, y1);
    nrm = nN;
    return (tN <= tF && tN > 1e-4) ? tN : -1.0;
}

vec3 oneLight(vec3 pos, vec3 nrm, vec3 vDir, vec3 base, float sh,
              vec3 lPos, vec3 lCol, float lInt) {
    vec3  lDir  = normalize(lPos - pos);
    float dist  = length(lPos - pos);
    float atten = 1.0 / (1.0 + dist * dist * 0.5);
    float ndl   = max(dot(nrm, lDir), 0.0);
    vec3  hv    = normalize(lDir + vDir);
    float spec  = pow(max(dot(nrm, hv), 0.0), sh);
    return lInt * atten * lCol * (ndl * base + spec * vec3(0.85));
}

vec3 light4(vec3 pos, vec3 nrm, vec3 vDir, vec3 base, float sh) {
    vec3  c  = base * 0.03;
    float qq = TAU / 4.0;
    float lh = CUBE_HEIGHT + 0.04;
    float lr = PILLAR_DIST * 0.55;
    c += oneLight(pos, nrm, vDir, base, sh, vec3(cos(0.0*qq)*lr, lh, sin(0.0*qq)*lr), vec3(1.0),  0.85);
    c += oneLight(pos, nrm, vDir, base, sh, vec3(cos(1.0*qq)*lr, lh, sin(1.0*qq)*lr), HEX_COLOR,  0.75);
    c += oneLight(pos, nrm, vDir, base, sh, vec3(cos(2.0*qq)*lr, lh, sin(2.0*qq)*lr), COLOR_B,    0.65);
    c += oneLight(pos, nrm, vDir, base, sh, vec3(cos(3.0*qq)*lr, lh, sin(3.0*qq)*lr), COLOR_C,    0.55);
    return c;
}

void main() {
    vec2 res = iResolution.xy;
    vec2 uv  = (v_fragCoord - 0.5 * res) / min(res.x, res.y);

    float camA   = camSpeedPhase * TAU;
    vec3  camPos = vec3(cos(camA) * CAM_DIST, CAM_HEIGHT, sin(camA) * CAM_DIST);
    float bobY   = CUBE_HEIGHT + sin(iTime * BOB_SPEED * TAU) * BOB_AMP;
    vec3  target = vec3(0.0, bobY, 0.0);

    vec3 camFwd   = normalize(target - camPos);
    vec3 camRight = normalize(cross(camFwd, vec3(0.0, 1.0, 0.0)));
    vec3 camUp    = normalize(cross(camRight, camFwd));

    vec3 ro = camPos;
    vec3 rd = normalize(camFwd + FOV_SCALE * (uv.x * camRight + uv.y * camUp));

    vec3 cubeCenter = vec3(0.0, bobY, 0.0);
    mat3 cubeRot    = rotAxis(ISO_AX, ROT_OFFSET + rotSpeedPhase * TAU);
    mat3 cubeRotInv = transpose(cubeRot);

    vec3  roCube = cubeRotInv * (ro - cubeCenter);
    vec3  rdCube = cubeRotInv * rd;
    vec3  cubeNrm;
    float tCube  = rayBox(roCube, rdCube, SIZE, cubeNrm);

    float tGround = (rd.y < -1e-5) ? (-ro.y / rd.y) : -1.0;

    float tPil0, tPil1, tPil2, tPil3;
    vec3  nPil0, nPil1, nPil2, nPil3;
    float qq = TAU / 4.0;
    tPil0 = rayHexPillar(ro, rd, vec2(1.0, 0.0) * PILLAR_DIST, PILLAR_R, PILLAR_HEIGHT, nPil0);
    tPil1 = rayHexPillar(ro, rd, vec2(0.0, 1.0) * PILLAR_DIST, PILLAR_R, PILLAR_HEIGHT, nPil1);
    tPil2 = rayHexPillar(ro, rd, vec2(-1.0, 0.0) * PILLAR_DIST, PILLAR_R, PILLAR_HEIGHT, nPil2);
    tPil3 = rayHexPillar(ro, rd, vec2(0.0, -1.0) * PILLAR_DIST, PILLAR_R, PILLAR_HEIGHT, nPil3);

    int   hitType = 0;
    float tHit    = 1e9;
    vec3  hitNrm  = vec3(0.0);

    if (tCube   > 1e-4 && tCube   < tHit) { tHit = tCube;   hitType = 1; hitNrm = cubeNrm; }
    if (tGround > 1e-4 && tGround < tHit) { tHit = tGround; hitType = 2; hitNrm = vec3(0,1,0); }
    if (tPil0   > 1e-4 && tPil0   < tHit) { tHit = tPil0;   hitType = 3; hitNrm = nPil0; }
    if (tPil1   > 1e-4 && tPil1   < tHit) { tHit = tPil1;   hitType = 4; hitNrm = nPil1; }
    if (tPil2   > 1e-4 && tPil2   < tHit) { tHit = tPil2;   hitType = 5; hitNrm = nPil2; }
    if (tPil3   > 1e-4 && tPil3   < tHit) { tHit = tPil3;   hitType = 6; hitNrm = nPil3; }

    vec3 col = BG_COLOR;
    const vec2 PDIR[4] = vec2[4](vec2(1.0, 0.0), vec2(0.0, 1.0), vec2(-1.0, 0.0), vec2(0.0, -1.0));
    vec3 PCOL[4] = vec3[4](COLOR_D, HEX_COLOR, COLOR_B, COLOR_C);

    // Each branch only picks the material of what the ray hit; it is lit ONCE afterwards.
    // (light4 used to be inlined four times: a shader that big runs with fewer GPU threads on the Pi.)
    vec3  hitPt   = ro + tHit * rd;
    vec3  mNrm    = hitNrm;
    vec3  mBase   = vec3(0.0);
    float mShin   = 80.0;
    bool  doLight = false;
    vec3  emit    = vec3(0.0);
    float edge    = 0.0;
    vec3  reflCol = vec3(0.0);
    float reflMix = 0.0;
    float shadow  = 1.0;
    float pAmt    = 0.0;
    float gapMask = 0.0;

    if (hitType == 1) {
        mNrm = cubeRot * cubeNrm;
        if      (abs(cubeNrm.y) > 0.5) mBase = COLOR_C;
        else if (abs(cubeNrm.x) > 0.5) mBase = mix(HEX_COLOR, COLOR_C, 0.35);
        else                            mBase = mix(COLOR_B,   COLOR_C, 0.30);
        mShin = 80.0; doLight = true;
        vec3  lp = abs(roCube + tHit * rdCube);
        float second = max(min(lp.x, lp.y), min(max(lp.x, lp.y), lp.z));
        edge = 1.0 - smoothstep(0.0, SIZE * 0.06, SIZE - second);
    } else if (hitType == 2) {
        mNrm = vec3(0.0, 1.0, 0.0);
        float hexR  = 1.0 / HEX_SCALE;
        vec2  hLoc  = hexTile(hitPt.xz, hexR);
        float hSDF  = sdHexagon(hLoc, hexR * 0.80);
        float hLine = smoothstep(0.0, hexR * 0.06, -hSDF);
        mBase = mix(GROUND_BASE, GROUND_BASE * 0.30, hLine * 0.75);
        mShin = 220.0; doLight = true;

        // reflection of the cube (simplified lighting)
        vec3  reflRd  = reflect(rd, mNrm);
        vec3  rNrm;
        float tRefl   = rayBox(cubeRotInv * (hitPt - cubeCenter), cubeRotInv * reflRd, SIZE, rNrm);
        if (tRefl > 0.0) {
            vec3 rBase;
            if      (abs(rNrm.y) > 0.5) rBase = COLOR_C;
            else if (abs(rNrm.x) > 0.5) rBase = mix(HEX_COLOR, COLOR_C, 0.35);
            else                         rBase = mix(COLOR_B,   COLOR_C, 0.30);
            reflCol = rBase * (0.25 + 0.75 * max(dot(cubeRot * rNrm, normalize(vec3(-0.3, 1.0, 0.4))), 0.0)) * 0.5;
            reflMix = 0.07 + pow(1.0 - abs(rd.y), 3.5) * 0.28;
        }

        vec2  shXZ  = hitPt.xz / SIZE;
        shadow = 1.0 - smoothstep(0.7, 0.0, max(abs(shXZ.x), abs(shXZ.y)) - 1.0) * 0.55;

        // pools of each pillar's colour on the floor
        for (int k = 0; k < 4; k++)
            emit += PCOL[k] * exp(-length(hitPt.xz - PDIR[k] * PILLAR_DIST) * 14.0) * 0.18 * INTENSITY;

        // Floor pulse rings — visible only in hex gaps
        float tileDist  = length(hitPt.xz);
        float maxRadius = 1.4;
        for (float i = 0.0; i < PULSE_RINGS; i++) {
            float rAge = fract(pulsePeriodCycles - i / PULSE_RINGS) * PULSE_PERIOD;
            if (rAge < PULSE_DUR) {
                float r          = (rAge / PULSE_DUR) * maxRadius;
                float distFront  = tileDist - r;
                float timeSince  = -distFront;
                float e1        = smoothstep(0.05, 0.0, abs(distFront));
                float trail     = smoothstep(0.18, 0.0, timeSince) * step(0.0, timeSince) * 0.45;
                float edgeFade  = smoothstep(1.0, 0.72, r / maxRadius); // fade last ~28%
                pAmt = max(pAmt, max(e1, trail) * edgeFade);
            }
        }
        gapMask = smoothstep(-hexR * 0.04, hexR * 0.04, hSDF);
    } else if (hitType >= 3) {
        int  pilIdx = hitType - 3;
        vec2 inward = pilIdx == 0 ? vec2(-1.0, 0.0) : (pilIdx == 1 ? vec2(0.0, -1.0) : (pilIdx == 2 ? vec2(1.0, 0.0) : vec2(0.0, 1.0)));
        vec3 pilCol = pilIdx == 0 ? COLOR_D : (pilIdx == 1 ? HEX_COLOR : (pilIdx == 2 ? COLOR_B : COLOR_C));
        if (hitNrm.y > 0.5) {
            emit = pilCol * 1.5;
        } else {
            mBase = GROUND_BASE * 0.6; mShin = 120.0; doLight = true;
            emit = pilCol * pow(max(0.0, dot(hitNrm.xz, inward)), 1.5) * 0.9;
        }
    } else {
        col = mix(BG_COLOR * 1.8, BG_COLOR, smoothstep(-0.05, 0.30, rd.y));
    }

    if (hitType > 0) {
        col = doLight ? light4(hitPt, mNrm, -rd, mBase, mShin) * INTENSITY : vec3(0.0);
        col = mix(col, mix(COLOR_C, vec3(1.0), 0.5) * 1.3, edge * 0.85);       // cube edges
        col = mix(col, reflCol, reflMix);                                        // floor reflection
        col = col * shadow + emit;
        if (pAmt > 0.001) col = mix(col, PULSE_COL * 2.5, pAmt * 0.75 * gapMask);
    }

    // glowing orbs on the pillar tops
    for (int k = 0; k < 4; k++) {
        vec2 pdir = PDIR[k];
        vec3 pc = PCOL[k];
        vec3 P  = vec3(pdir.x * PILLAR_DIST, PILLAR_HEIGHT + 0.025, pdir.y * PILLAR_DIST);
        vec3 toP = P - ro;
        float along = dot(toP, rd);
        if (along > 0.0 && along < tHit + 0.05) {
            float dRay = length(toP - rd * along);
            col += pc * (exp(-dRay * 90.0) * 0.6 + exp(-dRay * 22.0) * 0.12);
        }
    }
    fragColor = vec4(col, 1.0);
}
