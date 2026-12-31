#version 300 es
precision highp float;

// ============================================================
//  PROTOGEN EYE — Shader 03 : Cube 3D isométrique rotatif
// ============================================================

uniform float iTime;
uniform vec2 iResolution;

in vec2 v_fragCoord;
out vec4 fragColor;

// --- Paramètres (contrôlables via config.yaml / web UI) ---
uniform float rotSpeed;
uniform float rotSpeedPhase;         // ∫ rotSpeed dt, summed by the renderer (replaces iTime * rotSpeed: a change of rotSpeed never jumps)
uniform float size;
uniform vec3 bgColor;
uniform vec3 colorX;
uniform vec3 colorY;
uniform vec3 colorZ;
#define ROT_SPEED  rotSpeed
#define SIZE       size
#define BG_COLOR   bgColor
#define COLOR_X    colorX
#define COLOR_Y    colorY
#define COLOR_Z    colorZ

// --- Paramètres fixes ---
#define ROT_OFFSET 0.0
#define SPEED_X    0.2
#define SPEED_Y    0.0
#define SPEED_Z    0.0
#define AMB        0.56
#define KEY_DIR    vec3(-0.3,  1.5, -0.5)
#define KEY_INT    0.55
#define FILL_DIR   vec3( 1.5,  0.3,  1.0)
#define FILL_INT   0.35

// ============================================================

const float TAU  = 6.28318530718;
const vec3 ISO_AXIS = vec3(0.57735026919, 0.57735026919, 0.57735026919);

mat3 rotAxis(vec3 n, float a) {
    float c = cos(a), s = sin(a), t = 1.0 - c;
    float x = n.x, y = n.y, z = n.z;
    return mat3(
        c+x*x*t,   x*y*t+z*s, x*z*t-y*s,
        x*y*t-z*s, c+y*y*t,   y*z*t+x*s,
        x*z*t+y*s, y*z*t-x*s, c+z*z*t
    );
}

mat3 rotX(float a) {
    float c = cos(a), s = sin(a);
    return mat3(1,0,0,  0,c,s,  0,-s,c);
}
mat3 rotY(float a) {
    float c = cos(a), s = sin(a);
    return mat3(c,0,-s,  0,1,0,  s,0,c);
}
mat3 rotZ(float a) {
    float c = cos(a), s = sin(a);
    return mat3(c,s,0,  -s,c,0,  0,0,1);
}

float rayBox(vec3 ro, vec3 rd, float s, out vec3 nrm) {
    vec3 t1 = (-s - ro) / rd;
    vec3 t2 = ( s - ro) / rd;
    vec3 tN = min(t1, t2);
    vec3 tF = max(t1, t2);
    float near = max(max(tN.x, tN.y), tN.z);
    float far  = min(min(tF.x, tF.y), tF.z);
    if (near > far || far < 0.0) { nrm = vec3(0.0); return -1.0; }
    if      (tN.x >= tN.y && tN.x >= tN.z) nrm = vec3(-sign(rd.x), 0.0, 0.0);
    else if (tN.y >= tN.z)                  nrm = vec3(0.0, -sign(rd.y), 0.0);
    else                                    nrm = vec3(0.0, 0.0, -sign(rd.z));
    return near;
}

void main() {
    vec2 uv = (v_fragCoord - 0.5 * iResolution.xy) / min(iResolution.x, iResolution.y);

    float diag = ROT_OFFSET + rotSpeedPhase * TAU;

    mat3 R    = rotAxis(ISO_AXIS, diag)
              * rotZ(iTime * SPEED_Z * TAU)
              * rotY(iTime * SPEED_Y * TAU)
              * rotX(iTime * SPEED_X * TAU);
    mat3 Rinv = transpose(R);

    vec3 rd_w = normalize(vec3(-1.0, -1.0, -1.0));
    vec3 scrX = normalize(vec3( 1.0,  0.0, -1.0));
    vec3 scrY = normalize(vec3(-1.0,  2.0, -1.0));

    vec3 ro_w = uv.x * scrX + uv.y * scrY - rd_w * 5.0;

    vec3 ro = Rinv * ro_w;
    vec3 rd = Rinv * rd_w;

    vec3  nrm;
    float t = rayBox(ro, rd, SIZE, nrm);

    vec3 col = BG_COLOR;
    if (t > 0.0) {
        vec3 faceCol;
        if      (abs(nrm.y) > 0.5) faceCol = COLOR_Y;
        else if (abs(nrm.x) > 0.5) faceCol = COLOR_X;
        else                        faceCol = COLOR_Z;

        vec3 wNrm = R * nrm;

        float key  = max(dot(wNrm, normalize(KEY_DIR )), 0.0);
        float fill = max(dot(wNrm, normalize(FILL_DIR)), 0.0);
        float bright = AMB + KEY_INT * key + FILL_INT * fill;

        col = faceCol * clamp(bright, 0.0, 1.0);
    }

    fragColor = vec4(col, 1.0);
}
