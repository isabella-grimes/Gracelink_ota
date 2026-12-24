/**
 * Shaders for the airliners and birds in the home page's sky (sky-life.ts). They use the same view space, light and
 * tone curve as the sky itself (space-shader.ts), so they look as if photographed together with it.
 */

const LIGHT = /* glsl */ `
uniform vec3 uSun, uSunCol;             // main light: the Sun, or the Moon at night
uniform vec3 uUp, uSkyTop, uSkyLow, uGround;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
// light from everywhere else: sky above, a bright band at the horizon, the sea below
vec3 around(vec3 d) {
  float h = dot(d, uUp);
  return h > 0.0 ? mix(uSkyLow, uSkyTop, pow(min(h, 1.0), 0.55)) : mix(uSkyLow, uGround, pow(min(-h * 2.5, 1.0), 0.5));
}
vec3 ambient(vec3 n) { float h = dot(n, uUp); return mix(uGround, mix(uSkyLow, uSkyTop, 0.55), 0.5 + 0.5 * h) + uSkyLow * 0.18 * (1.0 - h * h); }
vec4 shown(vec3 c) { return vec4(pow(aces(c), vec3(1.0 / 2.2)), 1.0); }
`;

/** Where a point in view space lands in the small picture: uBox is that picture's middle and half size, on the screen. */
const PLACE = /* glsl */ `
uniform float uF;
uniform vec4 uBox;
uniform vec2 uRange;                    // nearest and farthest distance drawn
vec4 place(vec3 v) {
  float w = -v.z;
  return vec4((v.xy * uF - uBox.xy * w) / uBox.zw, ((uRange.y + uRange.x) * w - 2.0 * uRange.y * uRange.x) / (uRange.y - uRange.x), w);
}
`;

export const PLANE_VERTEX = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec2 aKind;
uniform mat3 uTurn;                     // the plane's own axes in view space
uniform vec3 uAt;
uniform mat4 uShadowFrom;
out vec3 vPos, vNormal, vShadow;
out vec2 vUv;
flat out int vKind;
${PLACE}
void main() {
  vec3 v = uTurn * aPos + uAt;
  vPos = v; vNormal = uTurn * aNormal; vUv = aUv; vKind = int(aKind.x + 0.5);
  vShadow = (uShadowFrom * vec4(aPos + aNormal * 0.07, 1.0)).xyz * 0.5 + 0.5;
  gl_Position = place(v);
}`;

export const SHADOW_VERTEX = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
uniform mat4 uShadowFrom;
void main() { gl_Position = uShadowFrom * vec4(aPos, 1.0); }`;
export const SHADOW_FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
void main() {}`;

export const PLANE_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vPos, vNormal, vShadow;
in vec2 vUv;
flat in int vKind;
uniform sampler2D uPaint, uGlow;
uniform sampler2DShadow uShadow;
uniform float uDark;                    // 0 by day, 1 at night: windows, and the lamps that light up the logo
uniform vec3 uTrim, uLine;              // colours of the wing tips and engines, and of the thin line on them
out vec4 outColor;
${LIGHT}
float shadow() {
  float s = 0.0;
  const float o = 1.1 / 1024.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) s += texture(uShadow, vec3(vShadow.xy + vec2(float(i), float(j)) * o, vShadow.z - 0.004));
  return s / 9.0;
}
// a thin joint between two panels at x = at
float joint(float x, float at, float wide) { float w = max(fwidth(x), 1e-5); return (1.0 - smoothstep(wide, wide + w * 1.5, abs(x - at))) * min(1.0, wide * 3.0 / w); }
void main() {
  vec3 n = normalize(vNormal), v = -normalize(vPos);
  vec3 base = vec3(0.62, 0.635, 0.66), glow = vec3(0.0);
  float shine = 0.55, tight = 60.0, metal = 0.0;
  if (vKind == 0 || vKind == 2) {
    base = texture(uPaint, vUv).rgb;
    shine = 1.0; tight = 220.0;
    if (vKind == 0) {
      base *= 1.0 - 0.1 * (joint(vUv.x, 0.2, 0.0006) + joint(vUv.x, 0.41, 0.0006) + joint(vUv.x, 0.66, 0.0006) + joint(vUv.x, 0.855, 0.0006));
      vec2 lights = texture(uGlow, vUv).rg;
      glow = (vec3(1.0, 0.74, 0.42) * lights.r * 1.5 + base * lights.g * 0.55) * uDark;
    } else glow = base * vec3(1.0, 0.93, 0.82) * uDark * 0.5 * smoothstep(1.02, 0.72, (vUv.y - 0.6) * 2.5); // logo lights shine up from the tailplane
  } else if (vKind == 1) {
    // wing: a polished front edge, joints along the flaps, a painted tip
    float k = abs(2.0 * vUv.y - 1.0), chord = 0.5 - 0.5 * cos(3.14159265 * k);
    base *= 1.0 - 0.45 * joint(chord, 0.7, 0.003) - 0.25 * joint(chord, 0.17, 0.002);
    base *= 1.0 - 0.3 * step(0.7, chord) * (joint(vUv.x, 0.31, 0.002) + joint(vUv.x, 0.64, 0.002) + joint(vUv.x, 0.84, 0.002));
    metal = 0.6 * smoothstep(0.075, 0.05, chord);
    base = mix(base, uLine, smoothstep(0.888, 0.892, vUv.x));
    base = mix(base, uTrim, smoothstep(0.904, 0.908, vUv.x));
  } else if (vKind == 3) {
    base = mix(vec3(0.6), uTrim, smoothstep(0.075, 0.08, vUv.x));
    base = mix(base, uLine, smoothstep(0.3, 0.303, vUv.x) * smoothstep(0.328, 0.325, vUv.x));
    metal = 1.0 - smoothstep(0.075, 0.08, vUv.x); shine = 1.0; tight = 180.0;
  } else if (vKind == 4) { base = vec3(0.012); shine = 0.25; }
  else if (vKind == 5) { base = vec3(0.2, 0.19, 0.18); metal = 0.7; tight = 40.0; }

  float ndl = max(dot(n, uSun), 0.0), ndv = max(dot(n, v), 0.0), lit = ndl > 0.0 ? shadow() * smoothstep(0.0, 0.12, ndl) : 0.0;
  vec3 c = base * (1.0 - metal) * (uSunCol * ndl * lit + ambient(n));
  // clear lacquer: the sky mirrored in it, more at a grazing angle, and the Sun's own glint
  float f = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 mirror = around(reflect(-v, n)), h = normalize(uSun + v);
  float glint = pow(max(dot(n, h), 0.0), tight) * (tight + 8.0) / 25.0;
  c = c * (1.0 - f * shine * 0.6) + mirror * mix(vec3(f * shine * 0.75), vec3(0.62), metal) + uSunCol * glint * mix(0.04, 0.5, metal) * shine * lit;
  outColor = shown(c + glow);
}`;

export const BIRD_VERTEX = /* glsl */ `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec2 aKind;
// one per bird
layout(location = 4) in vec4 aAt;       // place in the world, size
layout(location = 5) in vec4 aGo;       // direction of flight (unit), roll
layout(location = 6) in vec3 aBeat;     // where in its wing beat, how strongly it beats (0 gliding), how much its wings droop
uniform mat3 uWorld;                    // world (right, up, back) to view space
out vec3 vPos, vNormal;
out vec2 vUv;
flat out int vKind;
${PLACE}
const float SHOULDER = 0.045, WRIST = 0.27;
void main() {
  vec3 p = aPos, n = aNormal;
  float w = abs(aKind.y), side = sign(aKind.y);
  float beat = sin(aBeat.x), late = sin(aBeat.x - 1.15), up = max(cos(aBeat.x - 0.5), 0.0);
  float inner = mix(0.2, 0.12 + 0.6 * beat, aBeat.y), outer = mix(-0.16 - aBeat.z, 0.02 + 0.78 * late, aBeat.y);
  if (w > SHOULDER) {
    // the wing bends at the shoulder and again, a moment later, at the wrist; on the way up its tip folds back
    float a = w - SHOULDER, bend = smoothstep(WRIST - 0.05, WRIST + 0.05, w), t = mix(inner, outer, bend);
    float far = max(w - WRIST, 0.0), near = min(a, WRIST - SHOULDER);
    vec2 at = vec2(SHOULDER, 0.0) + near * vec2(cos(inner), sin(inner)) + far * vec2(cos(outer), sin(outer)) * (1.0 - 0.16 * up * aBeat.y);
    p = vec3(aPos.x - far * 0.42 * up * aBeat.y, at.y + aPos.y * cos(t), side * (at.x - aPos.y * sin(t)));
    n = vec3(aNormal.x, aNormal.y * cos(t) + side * aNormal.z * sin(t), aNormal.z * cos(t) - side * aNormal.y * sin(t));
  }
  p.y -= 0.028 * beat * aBeat.y;        // the body answers each beat
  vec3 f = aGo.xyz, r = normalize(cross(f, vec3(0.0, 1.0, 0.0))), u = cross(r, f);
  float c = cos(aGo.w), s = sin(aGo.w);
  mat3 turn = uWorld * mat3(f, u * c + r * s, r * c - u * s);
  vPos = turn * (p * aAt.w) + uWorld * aAt.xyz;
  vNormal = turn * n; vUv = aUv; vKind = int(aKind.x + 0.5);
  gl_Position = place(vPos);
}`;

export const BIRD_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec3 vPos, vNormal;
in vec2 vUv;
flat in int vKind;
out vec4 outColor;
${LIGHT}
void main() {
  vec3 n = normalize(vNormal), v = -normalize(vPos);
  if (dot(n, v) < 0.0) n = -n;
  vec3 base = vec3(0.5, 0.5, 0.49);
  float thin = 0.0;
  if (vKind == 7) {
    bool under = vUv.y > 1.5;
    float t = vUv.x, across = under ? vUv.y - 2.0 : vUv.y;     // along the wing; from its front edge to its back
    base = under ? vec3(0.44, 0.45, 0.46) : vec3(0.25, 0.27, 0.31);
    base = mix(base, vec3(0.56), smoothstep(0.8, 0.88, across) * (under ? 0.4 : 1.0));                        // pale rear edge
    // flight feathers: fine lines fanning out behind the wing
    float feather = abs(fract((t * 1.15 + across * 0.12) * 26.0) - 0.5);
    base *= 1.0 - 0.16 * smoothstep(0.45, 0.8, across) * smoothstep(0.32, 0.5, feather);
    base = mix(base, under ? vec3(0.14) : vec3(0.02), smoothstep(0.74, 0.86, t + 0.1 * across));                // black tips
    base = mix(base, vec3(0.5), smoothstep(0.03, 0.02, length(vec2(t - 0.945, (across - 0.5) * 0.12))));
    thin = 0.42 * smoothstep(0.05, 0.6, across);
  } else if (vKind == 8) base = vec3(0.75, 0.42, 0.04);
  float ndl = dot(n, uSun);
  // light also comes through the thin feathers from behind
  vec3 c = base * (uSunCol * (max(ndl, 0.0) + thin * max(-ndl, 0.0)) + ambient(n));
  c += uSunCol * pow(1.0 - max(dot(n, v), 0.0), 3.0) * 0.12 * max(dot(-v, uSun), 0.0);
  outColor = shown(mix(c, around(-v), 1.0 - exp(vPos.z / 420.0)));
}`;

/** Puts the small picture into the scene; far things pass behind the clouds (uBehind), whose cover is the kept sky's opacity. */
export const LAYER_VERTEX = /* glsl */ `#version 300 es
void main() { gl_Position = vec4(vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0, 0.0, 1.0); }`;
export const LAYER_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uLayer;
uniform highp sampler2D uSky;
uniform vec4 uPart;                     // corner of the box on the screen (pixels); picture coordinates per pixel
uniform float uAlpha, uBehind;
out vec4 outColor;
void main() {
  vec4 c = texture(uLayer, (gl_FragCoord.xy - uPart.xy) * uPart.zw);
  float hidden = uBehind * smoothstep(0.05, 0.75, texelFetch(uSky, ivec2(gl_FragCoord.xy), 0).a);
  outColor = c * uAlpha * (1.0 - hidden);
}`;

/** The vapour trail of a high flight: a ribbon from the engines back along the way it came. */
export const TRAIL_VERTEX = /* glsl */ `#version 300 es
uniform vec3 uHead, uBack;              // the plane, and the direction the trail runs, in view space
uniform float uLong, uF;
uniform vec2 uHalf;
out vec2 vAt;                           // metres behind the plane, metres to the side
void main() {
  float s = uLong * pow(float(gl_VertexID >> 1) / 40.0, 1.6), wide = 16.0 + s * 0.05, side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  vec3 a = uHead + uBack * s, b = a + uBack;
  vec2 p = a.xy * uF / -a.z, d = normalize(b.xy * uF / -b.z - p);
  p += vec2(-d.y, d.x) * side * wide * uF / -a.z;
  vAt = vec2(s, side * wide);
  gl_Position = vec4(p / uHalf, 0.0, 1.0);
}`;
export const TRAIL_FRAGMENT = /* glsl */ `#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uGrain;
uniform highp sampler2D uSky;
uniform vec3 uColor;
uniform float uAlpha, uMoved;           // metres flown, so that the vapour stays where it was made
out vec4 outColor;
float puff(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f); return texture(uGrain, (i + f + 0.5) / 256.0).r; }
void main() {
  float s = vAt.x, place = uMoved - s, old = 1.0 - exp(-s / 520.0);
  // two threads that swell, sway and grow into one another
  float y = vAt.y + (puff(vec2(place * 0.008, 3.0)) - 0.5) * 26.0 * old + (puff(vec2(place * 0.035, 9.0)) - 0.5) * 9.0 * old;
  float wide = 1.7 + 11.0 * old, gap = 5.8;
  float a = exp(-pow((y - gap) / wide, 2.0)) + exp(-pow((y + gap) / wide, 2.0));
  float grain = puff(vec2(place * 0.06, y * 0.12 + 20.0)) * 0.6 + puff(vec2(place * 0.19, y * 0.3 + 40.0)) * 0.4;
  a = min(a, 1.0) * mix(1.0, smoothstep(0.12, 0.75, grain), 0.35 + 0.6 * old);
  a *= smoothstep(24.0, 75.0, s) * exp(-s / 1100.0) * 0.8;
  a *= 1.0 - smoothstep(0.03, 0.6, texelFetch(uSky, ivec2(gl_FragCoord.xy), 0).a);
  outColor = vec4(uColor, 1.0) * a * uAlpha;
}`;

/** Lamps: soft points of light. */
export const LAMP_VERTEX = /* glsl */ `#version 300 es
uniform vec4 uLamp[9];                  // place on the screen (-1..1), size (x, y)
uniform vec3 uLampCol[9];
out vec2 vAt;
flat out vec3 vCol;
void main() {
  vAt = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vCol = uLampCol[gl_InstanceID];
  gl_Position = vec4(uLamp[gl_InstanceID].xy + vAt * uLamp[gl_InstanceID].zw, 0.0, 1.0);
}`;
export const LAMP_FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
in vec2 vAt;
flat in vec3 vCol;
out vec4 outColor;
void main() {
  float d = length(vAt);
  float core = exp(-d * d * 90.0), halo = max(exp(-d * 5.0) - 0.0067, 0.0) * 0.5;
  outColor = vec4(min(mix(vCol, vec3(1.0), core * 0.75) * core * 1.4 + vCol * halo, 1.0), 0.0);
}`;
