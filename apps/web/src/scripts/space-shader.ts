/**
 * Shaders for the home page's space scene (space-scene.ts). One full-screen triangle; every pixel
 * casts a ray from the camera and finds the Earth or the sky analytically, so the picture is sharp
 * at any screen size and nothing is pre-rendered.
 *
 * View space: camera at the origin looking down -z, y up. Earth radius 1. The camera can come
 * down into the atmosphere: then the sky turns blue and the ground fades into haze. Lighting is
 * computed in linear light, then tone-mapped and encoded for the screen.
 */

/** The pictures of the clouds reach this much past the screen's edges, so that there is something to blow in from there. */
export const PUFF_ROOM = '1.06';

export const VERTEX = /* glsl */ `#version 300 es
void main() {
  // one triangle that covers the screen
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 uRes;        // drawing buffer size in pixels
uniform float uHalfMin;   // half of the shorter side, in pixels
uniform float uF;         // focal length (1 / tan of half the field of view across the shorter side)
uniform vec3 uEarth;      // Earth centre
uniform mat3 uEarthRot;   // view → Earth surface (longitude/latitude) frame
uniform float uCloudShift;
uniform vec2 uWind;       // how far the low clouds have drifted (they also slowly change shape)
uniform vec3 uSun;        // unit direction towards the Sun
uniform float uSunVis;    // how much of the Sun's disc is not hidden (0..1)
uniform vec3 uSunScreen;  // Sun position on screen (x, y in shorter-side units) and how much it is on screen
uniform mat3 uStarRot;
uniform float uExposure;
// the visitor's weather
uniform vec4 uAir;        // clouds, rain, snow, fog (0..1)
uniform float uLow;       // 1 once the camera is under the clouds
uniform float uTime;      // seconds, for the rain and snow
uniform float uFlash;     // lightning
uniform float uSlant;     // how much the wind leans the rain
// the Moon: place on screen (shorter-side units), radius, lit share of the disc
uniform vec4 uMoon;
uniform vec4 uMoonTurn;   // cosine and sine of its tilt; sunlight on it, sideways and towards the viewer
uniform vec4 uMeteor;      // a shooting star: its head (xy) and the end of its tail (zw), in screen units like p
uniform float uMeteorGlow; // its brightness, 0 when there is none

uniform sampler2D uDay;    // sRGB colour
uniform sampler2D uNight;  // city lights, red channel
uniform sampler2D uClouds; // cloud cover, red channel
// the clouds from below (PUFFS): two pictures of them, one a moment older, that turn into one another
uniform sampler2D uPuffs, uPuffsNext;
uniform float uPuffMix;    // 0: only the first, 1: only the second
uniform vec4 uPuffDrift;   // how far the wind has carried the clouds since each was drawn (cloud heights)
uniform float uPuffBase;   // height of their undersides above the camera

out vec4 outColor;

const float PI = 3.14159265359;
const float ATMOS = 0.035;            // atmosphere height, Earth radii (drawn thicker than the real one)
const float CLOUD_ALT = 0.0004;       // a layer of small clouds about 2.5 km up, seen once the camera is low
const vec3 SUN_COLOR = vec3(1.0, 0.95, 0.88);
const vec3 SKY_BLUE = vec3(0.30, 0.55, 1.0);
const vec3 SUNSET = vec3(1.0, 0.45, 0.16);
const vec3 ZENITH = vec3(0.02, 0.11, 0.56);
const vec3 HORIZON = vec3(0.5, 0.72, 1.0);
const vec3 NIGHT_ZENITH = vec3(0.004, 0.008, 0.03);
const vec3 NIGHT_HORIZON = vec3(0.03, 0.045, 0.1);
const vec3 CITY_GLOW = vec3(0.12, 0.065, 0.03); // the lights of the city below, on the haze and the clouds

float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }

// value noise and a few octaves of it, for the clouds seen from close by
float vnoise(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 x) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * vnoise(x); x = x * 2.03 + vec2(17.1, 3.7); a *= 0.5; }
  return s;
}

// one picture of the clouds, moved on to where the wind has carried them by now: how far away each bit of cloud is
// (kept as haze) tells how far it has moved on the screen. The pictures reach a little past the screen's edges.
vec4 puffs(sampler2D s, vec2 drift, vec3 rd, vec3 up) {
  float rise = dot(rd, up) + 0.012;
  if (rise < 0.002) return vec4(0.0);
  vec3 right = normalize(vec3(1.0, 0.0, 0.0) - up * up.x), move = right * drift.x + cross(up, right) * drift.y;
  vec2 size = uHalfMin / uRes / ${PUFF_ROOM}, at = rd.xy / -rd.z * uF * size + 0.5;
  float t = (uPuffBase + 0.3) / max(rise, 0.02);
  for (int i = 0; i < 2; i++) {
    vec3 v = rd * t + move;
    at = v.xy / -v.z * uF * size + 0.5;
    if (i == 0) { vec4 k = texture(s, at); if (k.a > 0.03) t = -log(max(1.0 - k.b / k.a, 0.01)) / 0.055; }
  }
  // four look-ups around the spot even out the grain of the ray's strides
  vec2 tx = 0.8 / vec2(textureSize(s, 0));
  return 0.25 * (texture(s, at + tx * vec2(1.0, 0.33)) + texture(s, at + tx * vec2(-0.33, 1.0)) + texture(s, at - tx * vec2(1.0, 0.33)) + texture(s, at - tx * vec2(-0.33, 1.0)));
}

// nearest hit distance of a ray with a sphere, or -1
float hitSphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c;
  float b = dot(oc, rd);
  float h = b * b - (dot(oc, oc) - r * r);
  if (h < 0.0) return -1.0;
  float t = -b - sqrt(h);
  return t > 0.0 ? t : -1.0;
}

// longitude/latitude texture coordinates of a unit vector in the Earth's own frame
vec2 lonLat(vec3 n) {
  float lon = atan(-n.z, n.x);
  float lat = asin(clamp(n.y, -1.0, 1.0));
  return vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI);
}

// Texture lookups that stay sharp and seamless where longitude wraps around: derivatives are
// taken from whichever of two parameterisations is continuous at this pixel.
struct Grad { vec2 dx; vec2 dy; };
Grad gradOf(vec2 uv) {
  vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 dx1 = dFdx(uv), dy1 = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  return Grad(dot(dx1, dx1) < dot(dx2, dx2) ? dx1 : dx2, dot(dy1, dy1) < dot(dy2, dy2) ? dy1 : dy2);
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

vec3 stars(vec3 rd, float pixelAngle) {
  vec3 d = uStarRot * rd;
  vec3 a = abs(d);
  vec2 uv; float face;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0.0 ? 0.0 : 1.0; }
  else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0.0 ? 2.0 : 3.0; }
  else { uv = d.xy / a.z; face = d.z > 0.0 ? 4.0 : 5.0; }
  const float N = 180.0;
  vec2 g = (uv * 0.5 + 0.5) * N;
  vec2 cell = floor(g);
  vec2 seed = cell + face * 271.0;
  float h = hash12(seed);
  if (h > 0.45) return vec3(0.0);
  vec2 pos = cell + 0.15 + 0.7 * hash22(seed);
  // distance in angle: one cell spans about 2/N radians
  float dist = length(g - pos) * (2.0 / N) / pixelAngle; // in pixels
  float mag = pow(hash12(seed + 7.1), 9.0);              // most stars are faint
  float bright = 0.05 + 2.2 * mag;
  float core = exp(-dist * dist * 0.9);
  float t = hash12(seed + 3.3);
  vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.85, 0.7), t);
  return tint * bright * core;
}

// how much daylight there is where the camera is: 1 with the Sun well up, 0 at night
float daylight(vec3 up) { return smoothstep(-0.12, 0.2, dot(up, uSun)); }

// how grey the sky is under a closed layer of clouds
float gloom() { return smoothstep(0.65, 1.0, uAir.x) * uLow; }
// how much the Sun is at the horizon: 1 around sunrise and sunset
float lowSun(float sunUp) { return smoothstep(-0.17, -0.02, sunUp) * (1.0 - smoothstep(0.03, 0.26, sunUp)); }

// streaks of rain: thin falling lines, each column at its own offset
float rain(vec2 p, float scale, float speed, float seed) {
  p.x += p.y * uSlant;
  vec2 g = vec2(p.x * scale, p.y * scale * 0.11);
  float column = floor(g.x);
  g.y += uTime * speed + hash12(vec2(column, seed)) * 17.0;
  float h = hash12(vec2(column, floor(g.y)) + seed);
  vec2 f = fract(g);
  float line = smoothstep(0.05, 0.0, abs(f.x - 0.2 - 0.6 * hash12(vec2(floor(g.y), column + seed))));
  return line * smoothstep(0.0, 0.45, f.y) * smoothstep(0.62, 0.5, f.y) * step(h, 0.25 + 0.6 * uAir.y);
}
// snowflakes: soft dots that sway as they fall
float snow(vec2 p, float scale, float speed, float seed) {
  p.x += p.y * uSlant;
  vec2 g = p * scale + vec2(sin(uTime * 0.7 + p.y * 3.0 + seed) * 0.25, uTime * speed);
  vec2 cell = floor(g);
  vec2 at = 0.25 + 0.5 * hash22(cell + seed);
  float size = 0.06 + 0.1 * hash12(cell + seed * 1.7);
  return smoothstep(size, size * 0.3, length(fract(g) - at)) * step(hash12(cell + seed * 2.3), 0.3 + 0.6 * uAir.z);
}

// the sky seen from inside the atmosphere: deep blue overhead, pale at the horizon, bright round the Sun;
// at night a deep navy, with the city's glow low down
vec3 skyFrom(vec3 rd, vec3 up, float alt) {
  float dip = sqrt(max(2.0 * alt, 0.0));               // how far below level the horizon lies
  float e = max(dot(rd, up) + dip, 0.0);
  vec3 c = mix(HORIZON, ZENITH, 1.0 - exp(-e * 7.0));
  float mu = max(dot(rd, uSun), 0.0);
  c += vec3(1.0, 0.86, 0.62) * (pow(mu, 6.0) * 0.35 + pow(mu, 60.0) * 0.6);
  float sunUp = dot(up, uSun);
  c = mix(c, c * vec3(1.0, 0.7, 0.5), (1.0 - smoothstep(0.0, 0.3, sunUp)) * exp(-e * 6.0)); // warmer when the Sun is low
  float day = smoothstep(-0.12, 0.2, sunUp);
  vec3 night = mix(NIGHT_HORIZON, NIGHT_ZENITH, 1.0 - exp(-e * 5.0)) + CITY_GLOW * exp(-e * 9.0) * smoothstep(0.004, 0.0004, alt);
  c = mix(night, c, day);
  // sunrise and sunset: orange low down, rose higher up, strongest on the Sun's side
  float side = 0.5 + 0.5 * dot(normalize(rd - up * dot(rd, up)), normalize(uSun - up * sunUp + vec3(1e-4)));
  vec3 glow = mix(vec3(0.5, 0.2, 0.3), vec3(1.15, 0.45, 0.1), exp(-e * 2.6)) * mix(0.35, 1.0, smoothstep(-0.12, 0.05, sunUp));
  c = mix(c, glow, lowSun(sunUp) * (0.5 + 0.45 * side) * exp(-e * 1.3) * uLow * (1.0 - gloom()));
  return mix(c, mix(vec3(0.02, 0.023, 0.035), vec3(0.27, 0.31, 0.37), day), gloom() * 0.9);
}

// soft dark patch on the Moon
float mare(vec3 q, float x, float y, float r) { return smoothstep(r * 1.25, r * 0.55, length(q - vec3(x, y, sqrt(1.0 - x * x - y * y)))); }
// noise over a ball: three flat pictures blended by the way the surface faces, so there is no seam
float ballFbm(vec3 q, float size, float seed) {
  vec3 k = q * q; k *= k; k /= k.x + k.y + k.z;
  return k.z * fbm(q.xy * size + seed) + k.x * fbm(q.yz * size + seed + 31.0) + k.y * fbm(q.zx * size + seed + 57.0);
}

// craters, one in most cells of a grid: a darker floor, a bright rim, and for a few a splash of light dust around them
float craters(vec2 x) {
  vec2 cell = floor(x), f = x - cell;
  float s = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(float(i), float(j)), h = hash22(cell + o + 7.0);
    float r = 0.1 + 0.26 * h.x * h.x, d = length(o + 0.2 + 0.6 * h - f) / r;
    s += (0.7 * exp(-pow((d - 1.0) * 4.0, 2.0)) - 0.8 * smoothstep(1.0, 0.6, d) + step(0.8, h.y) * 0.9 * exp(-d * 0.9)) * step(0.3, hash12(cell + o + 3.0));
  }
  return s;
}
float ballCraters(vec3 q, float size) {
  vec3 k = q * q; k *= k * k; k /= k.x + k.y + k.z;
  return k.z * craters(q.xy * size + sign(q.z) * 9.0) + k.x * craters(q.yz * size + sign(q.x) * 23.0) + k.y * craters(q.zx * size + sign(q.y) * 37.0);
}

// the Moon's lit part at d (its disc is the unit circle). The phase stays as it is in the sky today, while the
// ball turns slowly (one round in 3 minutes): the near side with its seas, then the far side, which has hardly any
vec3 moonFace(vec2 d) {
  vec2 f = vec2(uMoonTurn.x * d.x + uMoonTurn.y * d.y, uMoonTurn.x * d.y - uMoonTurn.y * d.x);
  vec3 n = vec3(f, sqrt(max(1.0 - dot(f, f), 0.0)));
  float ndl = n.x * uMoonTurn.z + n.z * uMoonTurn.w;
  float a = uTime * (2.0 * PI / 180.0), c = cos(a), s = sin(a);
  vec3 q = vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
  vec3 w = q + 0.3 * vec3(ballFbm(q, 3.0, 3.0) - 0.48, ballFbm(q, 3.0, 19.0) - 0.48, 0.0);
  float west = mare(w, -0.25, 0.5, 0.3) + mare(w, -0.58, 0.16, 0.32) + mare(w, -0.24, -0.26, 0.23) + mare(w, -0.55, -0.38, 0.13) + mare(w, 0.0, 0.8, 0.12);
  float east = mare(w, 0.25, 0.44, 0.19) + mare(w, 0.44, 0.14, 0.23) + mare(w, 0.66, -0.08, 0.15) + mare(w, 0.76, 0.3, 0.1) + mare(w, 0.48, -0.26, 0.1);
  float back = smoothstep(0.24, 0.12, length(w - vec3(0.45, 0.42, -0.79))) + 0.6 * smoothstep(0.34, 0.2, length(w - vec3(-0.1, -0.75, -0.65)));
  float seas = min(west + east + back, 1.0);
  float tone = 0.8 - 0.24 * seas * (0.75 + 0.5 * ballFbm(q, 5.0, 60.0)) + 0.42 * (ballFbm(q, 4.0, 40.0) - 0.48)
             + (0.17 * ballCraters(q, 3.2) + 0.08 * ballCraters(q, 7.0)) * (1.0 - 0.75 * seas);
  tone += 0.14 * smoothstep(0.16, 0.0, length(q - vec3(-0.13, -0.68, 0.72)));          // Tycho, a bright crater in the south
  tone = 1.5 * pow(max(tone, 0.0), 3.0);                                               // the picture's own tone curve flattens bright tones: this puts the contrast back
  float lit = smoothstep(-0.02, 0.16, ndl) * (0.62 + 0.38 * sqrt(max(ndl, 0.0)));
  float earthshine = 0.012 * (1.0 - uMoon.w);                                          // the Earth's own light on a thin crescent
  return vec3(1.0, 0.965, 0.9) * tone * (lit * 1.5 + earthshine);
}

// a shooting star: a thin streak from uMeteor.zw (the end of its tail) to uMeteor.xy (its head)
vec3 meteor(vec2 p) {
  vec2 along = uMeteor.xy - uMeteor.zw;
  float s = clamp(dot(p - uMeteor.zw, along) / max(dot(along, along), 1e-6), 0.0, 1.0);
  float away = length(p - uMeteor.zw - along * s) * uHalfMin;          // drawing-buffer pixels from the streak
  float wide = max(uHalfMin * 0.0022, 0.7) * (0.35 + 0.65 * s);
  float head = length(p - uMeteor.xy) * uHalfMin / max(uHalfMin * 0.006, 1.2);
  return (mix(vec3(0.45, 0.62, 1.0), vec3(1.0, 0.97, 0.9), s * s) * exp(-away * away / (wide * wide)) * s * s * 1.5 + vec3(1.0, 0.98, 0.94) * exp(-head * head) * 1.6) * uMeteorGlow;
}

vec3 sunGlow(vec3 rd, float sunVis) {
  float c = clamp(dot(rd, uSun), -1.0, 1.0);
  float ang = acos(c);
  const float R = 0.0095;  // drawn a little larger than the real Sun, so it reads on a phone
  float disc = smoothstep(R * 1.08, R * 0.92, ang) * 60.0;
  float glow = exp(-ang * 55.0) * 2.4 + exp(-ang * 11.0) * 0.4 + exp(-ang * 3.0) * 0.035;
  // a soft horizontal streak, like a camera lens
  vec3 off = rd - uSun;
  float streak = exp(-abs(off.y) * 260.0) * exp(-abs(off.x) * 9.0) * 0.5;
  return SUN_COLOR * (disc + (glow + streak) * sunVis);
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uHalfMin;
  vec3 rd = normalize(vec3(p, -uF));
  vec3 ro = vec3(0.0);
  float pixelAngle = 1.0 / (uHalfMin * uF);

  // how far into the atmosphere the camera has come down (0 in space, 1 near the ground)
  float alt = length(uEarth) - 1.0;
  float inside = 1.0 - smoothstep(ATMOS * 0.3, ATMOS * 2.6, alt);
  vec3 up = -normalize(uEarth);

  float tE = hitSphere(ro, rd, uEarth, 1.0);

  // texture coordinates for every pixel (also where the Earth is missed), so derivatives are valid
  float tca = dot(uEarth, rd);
  vec3 nE = normalize(tE > 0.0 ? rd * tE - uEarth : rd * tca - uEarth);
  vec2 uvE = lonLat(uEarthRot * nE);
  Grad gE = gradOf(uvE);
  vec2 uvC = vec2(uvE.x + uCloudShift, uvE.y);

  // the Moon shows once it is dark, inside the atmosphere
  float moonUp = inside * (1.0 - smoothstep(-0.16, -0.02, dot(up, uSun))) * (1.0 - gloom());
  vec2 moonAt = (p - uMoon.xy) / uMoon.z;
  float moonAway = length(moonAt);

  vec3 col = vec3(0.0);
  float cover = 0.0;

  if (tE > 0.0) {
    vec3 n = nE;
    vec3 day = textureGrad(uDay, uvE, gE.dx, gE.dy).rgb;
    float night = textureGrad(uNight, uvE, gE.dx, gE.dy).r;
    float cloud = textureGrad(uClouds, uvC, gE.dx, gE.dy).r;
    float ndl = dot(n, uSun);
    float ndv = max(dot(n, -rd), 0.0);

    float wrap = clamp((ndl + 0.04) / 1.04, 0.0, 1.0);
    float terminator = smoothstep(-0.12, 0.16, ndl);
    vec3 sunLight = mix(mix(SUN_COLOR, SUNSET, 0.55), SUN_COLOR, smoothstep(0.0, 0.2, ndl));

    // oceans: blue-dominant, darker pixels of the day map
    float ocean = clamp((day.b - max(day.r, day.g)) * 6.0, 0.0, 1.0) * (1.0 - smoothstep(0.08, 0.3, dot(day, vec3(0.3, 0.6, 0.1))));
    vec3 h = normalize(uSun - rd);
    float spec = (pow(max(dot(n, h), 0.0), 140.0) * 1.8 + pow(max(dot(n, h), 0.0), 14.0) * 0.03) * ocean * terminator;

    vec3 ground = day * sunLight * wrap * terminator * (1.0 - 0.45 * cloud);
    ground += SUN_COLOR * spec * (1.0 - cloud);
    vec3 cloudCol = vec3(1.0) * sunLight * (wrap * 1.05) * terminator;
    vec3 surf = mix(ground, cloudCol, cloud * 0.92);

    // city lights on the night side, dimmed under clouds
    float dark = 1.0 - smoothstep(-0.22, 0.04, ndl);
    surf += vec3(1.0, 0.72, 0.42) * pow(night, 1.6) * 1.35 * dark * (1.0 - cloud * 0.75);

    // atmosphere seen from above: blue haze towards the edge, warm along the terminator
    float fres = pow(1.0 - ndv, 2.6);
    float dayside = smoothstep(-0.25, 0.25, ndl);
    vec3 haze = mix(SUNSET * 0.9, SKY_BLUE, smoothstep(-0.05, 0.35, ndl)) * dayside;
    surf = mix(surf, haze, fres * 0.75 * dayside * (1.0 - inside)) + haze * fres * 0.35 * (1.0 - inside);
    surf += SUNSET * exp(-abs(ndl) * 40.0) * 0.012 * (1.0 - cloud * 0.5);

    // seen from inside the atmosphere, the ground fades into the sky towards the horizon
    float fog = inside * (1.0 - exp(-tE * 16.0));
    surf = mix(surf, skyFrom(normalize(rd + up * 0.02), up, alt) * 0.95, fog);
    col = surf;
  } else {
    col = stars(rd, pixelAngle) * (1.0 - inside);
    if (inside > 0.0) {
      col = mix(col, skyFrom(rd, up, alt), inside);
      // at night the stars come out inside the atmosphere too, fading towards the horizon's haze
      float e = max(dot(rd, up) + sqrt(max(2.0 * alt, 0.0)), 0.0);
      col += stars(rd, pixelAngle) * inside * (1.0 - smoothstep(-0.2, -0.03, dot(up, uSun))) * 0.8 * smoothstep(0.0, 0.25, e)
           * (1.0 - smoothstep(1.03, 0.99, moonAway) * step(0.001, moonUp)); // none in front of the Moon's dark side
      if (uMeteorGlow > 0.0) col += meteor(p) * inside * smoothstep(0.02, 0.2, e);
      if (moonUp > 0.0) {
        float px = 1.0 / (uHalfMin * uMoon.z);                                 // one pixel, in Moon radii
        if (moonAway < 1.0 + px) col += moonFace(moonAt) * smoothstep(1.0 + px, 1.0 - px, moonAway) * moonUp;
        col += vec3(0.62, 0.72, 1.0) * (exp(-max(moonAway - 1.0, 0.0) * 1.5) * 0.085 + exp(-moonAway * 0.28) * 0.035) * uMoon.w * moonUp;
      }
    }
  }

  // low down: a layer of small clouds, too fine for the cloud map. From above it is a bright deck;
  // from below, a cloudy sky; passing through it, everything turns white (dark grey at night).
  if (alt < CLOUD_ALT) {
    vec4 k = uPuffMix < 1.0 ? puffs(uPuffs, uPuffDrift.xy, rd, up) : vec4(0.0);
    if (uPuffMix > 0.0) k = mix(k, puffs(uPuffsNext, uPuffDrift.zw, rd, up), uPuffMix);
    cover = k.a;
    if (k.a > 0.004) {
      vec3 part = k.rgb / k.a;
      float direct = part.r / 0.55, sunUp = dot(up, uSun), dusk = lowSun(sunUp) * (1.0 - gloom());
      vec3 day = SUN_COLOR * vec3(1.0, 0.99, 0.98) * direct * 2.3 * smoothstep(-0.05, 0.3, sunUp) + vec3(0.33, 0.41, 0.55) * part.g;
      // at sunrise and sunset the light is orange, the shaded sides mauve
      day = mix(day, vec3(2.9, 1.15, 0.5) * direct + vec3(0.27, 0.17, 0.24) * part.g, dusk * 0.9);
      // a closed layer is grey all over, with heavier and lighter patches, darker when it rains
      float patches = 1.0;
      if (gloom() > 0.0) {
        vec3 right = normalize(vec3(1.0, 0.0, 0.0) - up * up.x);
        vec2 q = vec2(dot(rd, right), dot(rd, cross(up, right))) / (max(dot(rd, up), 0.0) + 0.05) + uWind * 2500.0;
        float n = fbm(vec2(q.x * 0.9, q.y * 0.9 + uTime * 0.004) + 0.5 * fbm(q * 1.7 + 5.0));
        patches = mix(1.0, 1.62 - 1.3 * n, 0.85 * (1.0 - clamp(part.b, 0.0, 1.0)));
      }
      day = mix(day, vec3(0.42, 0.46, 0.53) * (0.35 + 0.85 * part.g + 0.35 * direct) * patches * (1.0 - 0.45 * max(uAir.y, uAir.z * 0.3)), gloom());
      vec3 dark = mix(CITY_GLOW * 0.35 + vec3(0.02, 0.028, 0.06), vec3(0.02, 0.028, 0.058), part.g) * (1.0 - 0.3 * gloom());
      vec3 cloudCol = mix(dark, day, daylight(up));
      // moonlight: silver edges, brightest around the Moon (at night the clouds are drawn lit from there)
      cloudCol += vec3(0.5, 0.6, 0.86) * (direct * (0.17 + 0.55 * exp(-moonAway * 0.3)) + 0.012 * part.g + 0.05 * exp(-moonAway * 0.42)) * uMoon.w * moonUp;
      cloudCol += vec3(0.55, 0.62, 0.8) * uFlash * (0.4 + 0.6 * part.g);
      cloudCol = mix(cloudCol, skyFrom(rd, up, alt), clamp(part.b, 0.0, 1.0) * 0.8);
      col = mix(col, cloudCol, k.a * inside);
    }
  }
  if (inside > 0.01) {
    if (alt >= CLOUD_ALT) {
    float rc = 1.0 + CLOUD_ALT;
    float b = dot(-uEarth, rd);
    float hh = b * b - (dot(uEarth, uEarth) - rc * rc);
    float tC = -1.0;
    if (hh > 0.0) { float sq = sqrt(hh); tC = -b - sq; }
    if (tC > 0.0 && (tE < 0.0 || tC < tE)) {
      vec3 nc = normalize(rd * tC - uEarth);
      vec3 right = normalize(vec3(1.0, 0.0, 0.0) - up * up.x);
      vec2 q = vec2(dot(nc, right), dot(nc, cross(right, up)));
      float w = 0.06 + tC * 2.5;                                     // softer far away, where it would shimmer
      float puff = fbm((q + uWind) * 900.0) * 0.75 + fbm((q + uWind * 1.7) * 4000.0 + 7.0) * 0.25 * (1.0 - smoothstep(0.0, 0.02, tC));
      // more of the sky is covered as the clouds grow: 0.5 is a few clouds, 1 a closed layer
      float edge = uAir.x < 0.5 ? mix(0.76, 0.47, uAir.x * 2.0) : mix(0.47, 0.1, uAir.x * 2.0 - 1.0);
      float cov = smoothstep(edge - w, edge + 0.13 + w * 0.5, puff);
      float lit = smoothstep(-0.05, 0.3, dot(nc, uSun));
      float thick = smoothstep(0.5, 0.85, puff);
      vec3 cloudCol = mix(vec3(0.62, 0.7, 0.85), SUN_COLOR * 1.15, thick) * lit;
      vec3 nightCol = mix(vec3(0.03, 0.04, 0.07), vec3(0.06, 0.07, 0.11), thick);           // dark tops, starlit
      cloudCol = mix(cloudCol, cloudCol * vec3(1.15, 0.62, 0.45), lowSun(dot(up, uSun)) * 0.8 * (1.0 - gloom()));
      // a closed layer is grey all over, darker when it rains, with softer and heavier patches
      cloudCol = mix(cloudCol, vec3(0.4, 0.44, 0.51) * (1.4 - 1.25 * puff) * (1.0 - 0.45 * max(uAir.y, uAir.z * 0.3)), gloom());
      cloudCol = mix(nightCol * (1.0 - 0.3 * gloom()), cloudCol, daylight(up));
      cloudCol = mix(cloudCol, skyFrom(rd, up, alt), (1.0 - exp(-tC * 30.0)) * 0.85);
      col = mix(col, cloudCol, cov * inside);
    }
    }
    float within = 1.0 - smoothstep(0.0, CLOUD_ALT * 0.35, abs(alt - CLOUD_ALT));
    col = mix(col, mix(vec3(0.07, 0.065, 0.08), vec3(0.86, 0.89, 0.93), daylight(up)), within);
  }

  // atmosphere glow around the edge of the Earth, seen from space
  if (tca > 0.0 && inside < 1.0) {
    vec3 q = rd * tca;
    float b = length(q - uEarth);
    if (b > 0.985 && b < 1.0 + ATMOS * 3.0) {
      float hgt = max(b - 1.0, 0.0) / ATMOS;
      float dens = exp(-hgt * 2.4) * smoothstep(0.985, 1.003, b);
      vec3 nq = normalize(q - uEarth);
      float nl = dot(nq, uSun);
      float lit = smoothstep(-0.32, 0.22, nl);
      float forward = pow(max(dot(rd, uSun), 0.0), 18.0); // the Sun behind the Earth lights the rim
      vec3 rim = mix(SUNSET, SKY_BLUE, smoothstep(-0.1, 0.35, nl)) * lit * 0.9
               + mix(SUNSET, vec3(1.0, 0.8, 0.55), 0.4) * forward * 3.5 * uSunVis
               + SUNSET * exp(-abs(nl) * 9.0) * 0.35;
      col += rim * dens * (1.0 - inside);
    }
  }

  // the Sun: its disc only where the Earth is not in front, its glare over everything
  if (tE < 0.0) col += sunGlow(rd, uSunVis) * mix(1.0, 0.35, inside) * (1.0 - gloom()) * (1.0 - uAir.w);
  else {
    float ang = acos(clamp(dot(rd, uSun), -1.0, 1.0));
    col += SUN_COLOR * (exp(-ang * 55.0) * 1.6 + exp(-ang * 11.0) * 0.3) * uSunVis * (1.0 - inside);
  }

  // lens ghosts on the line from the Sun through the centre of the picture
  if (uSunScreen.z > 0.0) {
    vec2 s = uSunScreen.xy;
    for (int i = 0; i < 3; i++) {
      float k = i == 0 ? -0.45 : (i == 1 ? -0.9 : 0.35);
      float rad = i == 0 ? 0.07 : (i == 1 ? 0.16 : 0.045);
      vec3 tint = i == 0 ? vec3(0.45, 0.65, 1.0) : (i == 1 ? vec3(0.9, 0.55, 0.3) : vec3(0.6, 1.0, 0.7));
      float d = length(p - s * k);
      col += tint * smoothstep(rad, rad * 0.55, d) * 0.035 * uSunScreen.z * uSunVis;
    }
  }

  // fog, rain and snow in front of everything
  float light = mix(0.12, 1.0, daylight(up));
  col = mix(col, vec3(0.36, 0.39, 0.43) * light * light, uAir.w * (0.72 + 0.2 * fbm(p * 1.4 + uTime * 0.03)));
  if (uAir.y > 0.0) col += vec3(0.62, 0.7, 0.82) * light * (rain(p, 16.0, 4.5, 3.0) * 0.4 + rain(p, 30.0, 6.0, 11.0) * 0.22) * min(1.0, uAir.y * 2.5);
  if (uAir.z > 0.0) col = mix(col, vec3(0.95, 0.97, 1.0) * max(light, 0.35), min(1.0, snow(p, 5.0, 0.55, 2.0) + snow(p, 9.0, 0.75, 5.0) * 0.8 + snow(p, 16.0, 0.95, 9.0) * 0.55) * 0.85 * min(1.0, uAir.z * 2.5));
  col += vec3(0.16, 0.19, 0.27) * uFlash;

  col = aces(col * uExposure);
  col = pow(col, vec3(1.0 / 2.2));
  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0; // dither: no banding in the dark gradients
  outColor = vec4(col, cover);                       // the clouds' cover, for what flies behind them (sky-life.ts)
}`;

/** The kept sky (space-scene.ts) onto the screen, pixel by pixel. */
export const COPY = /* glsl */ `#version 300 es
precision highp float;
uniform highp sampler2D uSky;
out vec4 outColor;
void main() { outColor = vec4(texelFetch(uSky, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`;

/**
 * The clouds seen from below, as real volumes: a ray through each pixel collects cloud and the light that gets
 * through to it. Long strides through clear air, short ones in and around cloud, so the detail is where it can be
 * seen. Drawn into pictures of their own, a strip per frame (space-scene.ts), and coloured in the picture above.
 * Out: direct light, light from the sky, haze in front (all times cover), cover. Lengths: 1 is the height of
 * the clouds' flat undersides.
 */
export const PUFFS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uGrain;  // 256 px of random values; green is red moved by (37, 239), so one look-up spans two layers
uniform vec2 uRes;
uniform float uHalfMin, uF, uBase, uCover, uChurn, uGrit; // uGrit: another grain for every picture
uniform vec3 uUp, uLight;
uniform vec2 uWind;
out vec4 outColor;

float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 rg = textureLod(uGrain, (i.xy + vec2(37.0, 239.0) * i.z + f.xy + 0.5) / 256.0, 0.0).yx;
  return mix(rg.x, rg.y, f.z);
}
// rounded heaps with sharp creases between them, like a cauliflower
float heaps(vec3 x) { return abs(2.0 * noise(x) - 1.0); }
const float THICK = 0.95;
const mat3 TURN = mat3(0.0, 0.8, 0.6, -0.8, 0.36, -0.48, -0.6, -0.48, 0.64); // so that the grids of the noises do not line up
float profile(float height) { return smoothstep(0.0, 0.05, height) * (1.0 - smoothstep(0.5, 1.0, height)); } // flat underneath, heaped on top
// how much cloud there could be at most: the big shapes only
float mass(vec3 p, float height) {
  float need = mix(0.74, 0.2, uCover) + 0.32 * height * (1.0 - 0.6 * smoothstep(0.7, 1.0, uCover));
  return 0.36 * noise(vec3(p.x, p.y * 0.4, p.z) * 0.42 + 9.0) + 0.36 * noise(TURN * p * 1.25) - need;
}
// Detail finer than the ray's strides would turn into noise. Nobody walks round these clouds, so the fine detail is drawn
// out along every line of sight: as sharp as ever on the screen, and slow enough for the strides to follow.
vec3 along(vec3 p) {
  vec3 at = vec3(uWind.x, -uBase, uWind.y), v = p - at;
  return v * pow(3.0 / max(length(v), 0.05), 0.55) + at;
}
// the heaps and wisps are cut out of the big shapes, more at the edges than inside; below 0 outside the cloud
float density(vec3 p, float height, float m, float fine) {
  vec3 q = p + vec3(0.0, -uChurn, 0.0);
  q = TURN * q;
  float n = m + 0.17 * heaps(q * 2.6) + 0.02;
  if (fine > 0.0) {
    q = along(p) - vec3(0.0, uChurn, 0.0);
    q = TURN * q + 0.03 * (noise(q * 5.0 + 3.0) - 0.5);
    n += 0.1 * heaps(q * 5.7 + 4.0);
    if (n + 0.1 < 0.0) return n * 11.0;
    n += 0.075 * heaps(q * 12.9 + 7.0) + fine * (0.05 * heaps(q * 28.0) + 0.03 * noise(q * 61.0)) - 0.035;
  } else n += 0.075;
  return n * 11.0;
}
float shade(vec3 p, float height, vec3 sun, float d, float fine) {
  vec3 q = p + sun * d;
  float h = height + sun.y * d / THICK;
  if (h > 1.0) return 0.0;
  return clamp(density(q, h, mass(q, h), fine), 0.0, 1.0) * profile(h);
}
void main() {
  vec2 s = (gl_FragCoord.xy - 0.5 * uRes) / uHalfMin;
  vec3 rd = normalize(vec3(s, -uF));
  vec3 right = normalize(vec3(1.0, 0.0, 0.0) - uUp * uUp.x), ahead = cross(uUp, right);
  mat3 world = transpose(mat3(right, uUp, ahead));
  rd = world * rd;
  vec3 sun = world * uLight;
  sun = normalize(vec3(sun.x, max(sun.y, 0.12), sun.z));
  outColor = vec4(0.0);
  float rise = rd.y + 0.012;                       // the layer curves down behind the horizon
  if (rise <= 0.004) return;
  float t = uBase / rise, end = min((uBase + THICK) / rise, 34.0);
  if (t >= end) return;
  float jitter = fract(uGrit + 52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  t += (0.09 + 0.045 * t) * jitter;
  float clear = 1.0, direct = 0.0, sky = 0.0, haze = 0.0;
  float mu = dot(rd, sun);
  // cloud throws light mostly onwards, some back
  float phase = 0.6 + 1.5 * pow(max(mu, 0.0), 9.0) + 0.35 * pow(max(mu, 0.0), 3.0) + 0.2 * max(-mu, 0.0);
  bool close = false;                              // at or in a cloud: short strides
  int missed = 0;
  float before = -1.0;                             // what the last short stride found
  for (int i = 0; i < 110; i++) {
    if (t >= end) break;
    float height = (t * rise - uBase) / THICK, stride = 0.09 + 0.045 * t;
    vec3 p = vec3(rd.x * t + uWind.x, height * THICK, rd.z * t + uWind.y);
    float m = mass(p, height);
    if (m + 0.32 < 0.0) {
      if (close && ++missed > 2) close = false;
      before = -1.0;
      t += close ? stride * 0.2 : stride;
      continue;
    }
    if (!close) { close = true; t -= stride * 0.8; continue; } // it may have begun within the last long stride
    missed = 0;
    float fine = 1.0 - smoothstep(6.0, 16.0, t), dt = stride * 0.2;
    float found = density(p, height, m, fine), p0 = profile(height);
    // the cloud within this stride: where its edge lies between the two ends is worked out, or the edges would be ragged
    float d = 0.0;
    if (found > 0.0) d = before > 0.0 ? 0.5 * (min(found, 1.0) + min(before, 1.0)) : 0.5 * min(found, 1.0) * found / (found - before);
    else if (before > 0.0) d = 0.5 * min(before, 1.0) * before / (before - found);
    d *= p0;
    before = found;
    if (d > 0.004) {
      // how much cloud lies between here and the Sun: lumps close by, then the whole body
      float near = shade(p, height, sun, 0.035, fine) * 0.05 + shade(p, height, sun, 0.1, fine) * 0.1;
      float body = shade(p, height, sun, 0.24, 0.0) * 0.2 + shade(p, height, sun, 0.52, 0.0) * 0.34;
      float tau = near * 20.0 + body * 9.0;
      float through = 0.72 * exp(-tau) + 0.2 * exp(-tau * 0.32) + 0.08 * exp(-tau * 0.08);
      float powder = 1.0 - 0.5 * exp(-d * 4.0);
      float kept = exp(-d * dt * 21.0), here = clear * (1.0 - kept);
      direct += here * through * powder * phase;
      sky += here * (0.26 + 0.74 * smoothstep(0.0, 0.8, height)) * (1.0 - 0.45 * near * 6.6);
      haze += here * (1.0 - exp(-t * 0.055));
      clear *= kept;
      if (clear < 0.02) { clear = 0.0; break; }
    } else dt *= 1.5;
    t += dt;
  }
  float cover = (1.0 - clear) * smoothstep(0.004, 0.03, rise);
  outColor = vec4(direct * 0.55, sky, haze, 1.0 - clear) * (cover / max(1.0 - clear, 1e-3));
}`;
