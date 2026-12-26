/**
 * Shaders for the home page's space scene (space-scene.ts). One full-screen triangle; every pixel
 * casts a ray from the camera and finds the Earth or the sky analytically, so the picture is sharp
 * at any screen size and nothing is pre-rendered.
 *
 * View space: camera at the origin looking down -z, y up. Earth radius 1. The light of the air (its blue, the haze
 * over far ground, sunrise and dusk) comes from atmosphere.ts and is the same from space down to the shore. Lighting
 * is computed in linear light, then tone-mapped and encoded for the screen.
 */
import { ATMOSPHERE } from './atmosphere';
import { FALLING } from './falling';

/** The pictures of the clouds reach this much past the screen's edges, so that there is something to blow in from there. */
export const PUFF_ROOM = '1.06';
/** The flat picture of the sky behind everything (tools/make-space-assets.py): how far it reaches, and the cells its real
 *  stars are kept in, one to a cell. The faint ones that fill the sky between them have cells half as big. */
export const STARS = { x: 1.28, y: 0.8, across: 192, down: 120 };

export const VERTEX = /* glsl */ `#version 300 es
void main() {
  // one triangle that covers the screen
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** From light to screen colours: natural ones stay exactly as they are, and very bright light pales instead of being cut off
 *  (after the Khronos PBR Neutral tone mapper, with a longer, softer shoulder). */
export const SHOWN = /* glsl */ `
vec3 shown(vec3 c) {
  const float FROM = 0.62;
  c = max(c, 0.0);
  float least = min(c.r, min(c.g, c.b));
  c -= least < 0.08 ? least - 6.25 * least * least : 0.04;
  float most = max(c.r, max(c.g, c.b));
  if (most > FROM) {
    float now = 1.0 - (1.0 - FROM) * (1.0 - FROM) / (most + 1.0 - 2.0 * FROM);
    c = mix(c * now / most, vec3(now), 1.0 - 1.0 / (0.12 * (most - now) + 1.0));
  }
  return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}`;

/** The picture's own vertex shader: also works out, once for all pixels, the light that falls on the clouds. */
export const SKY_VERTEX = /* glsl */ `#version 300 es
precision highp float;
${ATMOSPHERE}
uniform float uSunUp, uGain, uSunVis;
flat out vec3 vSun, vSky, vSunSeen;     // sunlight at the clouds; light from the whole sky; the Sun as the camera sees it
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
  vSun = sunAt(max(1.0006, min(uAway.x, 1.002)), uSunUp) * uGain;
  vSun = mix(vec3(dot(vSun, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.06, 1.0, 0.94), vSun, mix(0.5, 0.8, smoothstep(0.0, 0.12, uSunUp))); // (part of it has been through other clouds)
  vSky = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float around = cos((float(i) + 0.5) * 0.7853982);
    vSky += (domeAt(0.12, around).rgb * 0.15 + domeAt(0.4, around).rgb * 0.35 + domeAt(0.8, around).rgb * 0.5) * 0.25;
  }
  vSky = mix(vSky, dot(vSky, vec3(0.2126, 0.7152, 0.0722)) * vec3(0.62, 0.96, 1.75), 0.85 * smoothstep(-0.03, -0.11, uSunUp)); // blue after sunset
  vSunSeen = vec3(0.0);
  if (uAway.x < TOP) vSunSeen = through(uAway.x, max(uSunUp, uAway.z));
  else for (int i = 0; i < 5; i++) {                      // rising, its top is white while its foot is still red
    float low = uAway.x * (sqrt(max(1.0 - uSunUp * uSunUp, 0.0)) + (float(i) * 0.5 - 1.0) * 0.0095);
    vec3 rim = through(max(low, 1.0), 0.0);
    vSunSeen += (low < 1.0 && uSunUp < 0.0 ? vec3(0.0) : low < TOP ? rim * rim : vec3(1.0)) / 5.0;
  }
  vSunSeen *= uSunVis;
}`;

export const FRAGMENT = /* glsl */ `#version 300 es
precision highp float;

uniform vec2 uRes;        // drawing buffer size in pixels
uniform float uHalfMin;   // half of the shorter side, in pixels
uniform float uF;         // focal length (1 / tan of half the field of view across the shorter side)
uniform vec3 uUp;         // away from the Earth's centre
uniform mat3 uEarthRot;   // view → Earth surface (longitude/latitude) frame
uniform float uCloudShift;
uniform vec2 uWind;       // how far the low clouds have drifted (they also slowly change shape)
uniform vec3 uSun;        // unit direction towards the Sun
uniform vec3 uSunFlat;    // the same along the horizon
uniform vec3 uSunOver;    // and in the Earth's own frame
uniform float uSunUp, uGain; // cosine of its angle from straight up; how bright the picture is made
uniform mat3 uStarRot;
uniform float uNightAir;  // 0..1: under a night sky
uniform float uVeil;      // how much of the haze over the ground shows: less from space
uniform vec2 uMapSize;    // pixels of the map of the clouds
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
uniform sampler2D uDetail; // finer structure than the maps have (DETAIL)
uniform sampler2D uMilky;  // the Milky Way, sRGB colour
uniform sampler2D uStars;  // one star per cell: place in the cell, brightness, colour
uniform sampler2D uMoonMap; // upper half: how light its ground is, lower half: how high
// the clouds from close by (PUFFS): two pictures of them, one a moment older, that turn into one another
uniform sampler2D uPuffs, uPuffsNext;
uniform float uPuffMix;    // 0: only the first, 1: only the second
uniform vec4 uPuffDrift;   // how far the wind has carried the clouds since each was drawn (cloud heights)
uniform float uHigh;       // the camera's height; 1 is that of the clouds' undersides
uniform float uPuffAmount; // 0 far out in space, where the map shows the clouds, to 1

flat in vec3 vSun, vSky, vSunSeen;
out vec4 outColor;

const float PI = 3.14159265359;
const vec3 NIGHT_ZENITH = vec3(0.0045, 0.0075, 0.019);
const vec3 NIGHT_HORIZON = vec3(0.021, 0.031, 0.052);
const vec3 CITY_GLOW = vec3(0.05, 0.036, 0.024); // the lights of the city below, on the haze and the clouds
${ATMOSPHERE}
${SHOWN}
${FALLING}
float light(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// smooth cloudy noise, ready-made
float cloudy(vec2 x, float level) { return textureLod(uDetail, x, max(level, 0.0)).g; }

// one picture of the clouds, moved on to where the wind has carried them by now: how far away each bit of cloud is
// (kept as haze) tells how far it has moved on the screen. The pictures reach a little past the screen's edges.
vec4 puffs(sampler2D s, vec2 drift, vec3 rd) {
  vec2 size = uHalfMin / uRes / ${PUFF_ROOM}, at = rd.xy / -rd.z * uF * size + 0.5;
  if (uHigh < 1.0) {
    float rise = dot(rd, uUp) + 0.012;
    if (rise < 0.002) return vec4(0.0);
    vec3 right = normalize(vec3(1.0, 0.0, 0.0) - uUp * uUp.x), move = right * drift.x + cross(uUp, right) * drift.y;
    float t = (max(1.0 - uHigh, 0.02) + 0.3) / max(rise, 0.02);
    for (int i = 0; i < 2; i++) {
      vec3 v = rd * t + move;
      at = v.xy / -v.z * uF * size + 0.5;
      if (i == 0) { vec4 k = texture(s, at); if (k.a > 0.03) t = max(-log(max(1.0 - k.b / k.a, 0.01)) / 0.055, 0.05); } // (never 0: that near, their haze is too little for a picture of 256 steps)
    }
  }
  // four look-ups around the spot even out the grain of the ray's strides
  vec2 tx = 0.8 / vec2(textureSize(s, 0));
  return 0.25 * (texture(s, at + tx * vec2(1.0, 0.33)) + texture(s, at + tx * vec2(-0.33, 1.0)) + texture(s, at - tx * vec2(1.0, 0.33)) + texture(s, at - tx * vec2(-0.33, 1.0)));
}

// longitude/latitude texture coordinates of a unit vector in a body's own frame
vec2 lonLat(vec3 n) { return vec2(0.5 + atan(-n.z, n.x) / (2.0 * PI), 0.5 - asin(clamp(n.y, -1.0, 1.0)) / PI); }

// Texture lookups that stay sharp and seamless where longitude wraps around: derivatives are
// taken from whichever of two parameterisations is continuous at this pixel.
struct Grad { vec2 dx; vec2 dy; };
Grad gradOf(vec2 uv) {
  vec2 uv2 = vec2(fract(uv.x + 0.5) - 0.5, uv.y);
  vec2 dx1 = dFdx(uv), dy1 = dFdy(uv), dx2 = dFdx(uv2), dy2 = dFdy(uv2);
  return Grad(dot(dx1, dx1) < dot(dx2, dx2) ? dx1 : dx2, dot(dy1, dy1) < dot(dy2, dy2) ? dy1 : dy2);
}

// the real stars and the Milky Way. pixel: the angle one pixel covers
// the flat picture of the sky, and its cells with a star in each
const vec2 SKY_SIZE = vec2(${(2 * STARS.x).toFixed(2)}, ${(2 * STARS.y).toFixed(2)}), CELLS = vec2(${STARS.across}.0, ${STARS.down}.0);
vec3 tintOf(float t) { return t < 0.4 ? mix(vec3(0.62, 0.77, 1.0), vec3(1.0, 0.98, 0.95), t * 2.5) : mix(vec3(1.0, 0.98, 0.95), vec3(1.0, 0.6, 0.32), (t - 0.4) * 1.67); }
vec3 starlight(vec3 rd, float pixel) {
  vec3 d = uStarRot * rd;
  vec2 at = d.xy / max(-d.z, 0.1) / SKY_SIZE + 0.5;
  if (d.z > -0.2 || min(at.x, at.y) < 0.0 || max(at.x, at.y) > 1.0) return vec3(0.0);
  vec3 band = textureLod(uMilky, vec2(at.x, 1.0 - at.y), 0.0).rgb;
  band = mix(vec3(light(band)), band, 0.3);
  vec3 c = band * 0.03;
  float finest = -d.z / (pixel * max(1.0, uHalfMin / 520.0));   // pixels per unit of the flat picture
  // the real stars: a sharp point, and round the bright ones a faint glow
  vec2 x = at * CELLS, cell = floor(x);
  vec4 s = texelFetch(uStars, ivec2(cell) + ivec2(0, ${2 * STARS.down}), 0);
  if (s.b > 0.0) {
    vec2 off = (x - cell - s.rg) / CELLS * SKY_SIZE * finest;
    float away = dot(off, off), strong = 0.05 * exp2(s.b * 9.6);
    float shape = exp(-away * 0.9) + 0.016 * (1.0 - smoothstep(16.0, 60.0, away)) / (1.0 + away * 0.25);
    // low in the sky the restless air makes them shimmer, slowly and a little
    c += tintOf(s.a) * strong * shape * (1.0 + 0.16 * uNightAir * sin(uTime * (1.1 + 1.7 * s.r) + s.g * 40.0));
  }
  // and countless faint ones, crowded in the Milky Way
  x = at * CELLS * 2.0; cell = floor(x);
  s = texelFetch(uStars, ivec2(cell), 0);
  if (s.b > 0.0) {
    vec2 off = (x - cell - s.rg) / CELLS * 0.5 * SKY_SIZE * finest;
    c += tintOf(s.a) * s.b * s.b * (0.05 + 0.75 * band.g) * exp(-dot(off, off) * 1.1);
  }
  return c;
}

// how grey the sky is under a closed layer of clouds
float gloom() { return smoothstep(0.65, 1.0, uAir.x) * uLow; }

// the map of the Moon: how light its ground is (lower: 0) or how high (lower: 1)
float moonMap(vec2 at, float lower, float level) { return textureLod(uMoonMap, vec2(fract(at.x), (clamp(at.y, 0.002, 0.998) + lower) * 0.5), level).r; }
// the Moon's lit part at d (its disc is the unit circle), from NASA's maps of its colour and heights. The phase stays as
// it is in the sky today, while the ball turns slowly (one round in 3 minutes)
vec3 moonFace(vec2 d) {
  vec2 f = vec2(uMoonTurn.x * d.x + uMoonTurn.y * d.y, uMoonTurn.x * d.y - uMoonTurn.y * d.x);
  vec3 n = vec3(f, sqrt(max(1.0 - dot(f, f), 0.0)));
  // its own frame: longitude 0, the middle of the near side, towards the viewer at first
  float a = uTime * (2.0 * PI / 180.0), c = cos(a), s = sin(a);
  vec3 q = vec3(s * n.x + c * n.z, n.y, s * n.z - c * n.x);
  vec2 at = lonLat(q);
  float level = max(log2(1024.0 / (PI * uHalfMin * uMoon.z)) - 0.35, 0.0), ground = moonMap(at, 0.0, level);
  // slopes, from the heights a little to the east and to the north
  const vec2 E = vec2(1.0 / 720.0, 1.0 / 360.0);
  float slim = max(sqrt(1.0 - q.y * q.y), 0.25);
  float east = moonMap(at + vec2(E.x, 0.0), 1.0, level) - moonMap(at - vec2(E.x, 0.0), 1.0, level);
  float north = moonMap(at - vec2(0.0, E.y), 1.0, level) - moonMap(at + vec2(0.0, E.y), 1.0, level);
  vec3 toEast = normalize(vec3(n.z, 0.0, -n.x) + 1e-5), toNorth = cross(n, toEast);
  vec3 bumpy = normalize(n - (toEast * east / slim + toNorth * north) * 2.6);
  float sun = dot(bumpy, vec3(uMoonTurn.z, 0.0, uMoonTurn.w)), smoothSun = dot(n, vec3(uMoonTurn.z, 0.0, uMoonTurn.w));
  // dust throws light back the way it came: a full Moon is as bright at its edge as in the middle
  float lit = max(sun, 0.0) / (max(sun, 0.0) + 0.75 * n.z + 0.08) * smoothstep(-0.04, 0.1, smoothSun);
  float tone = pow(ground, 2.1) * 2.3;
  float earthshine = 0.022 * (1.0 - uMoon.w);                       // the Earth's own light on a thin crescent
  return vec3(1.0, 0.955, 0.88) * tone * (lit * 3.4 + earthshine);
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

// Where the map of the clouds is drawn bigger than it is, its greys are broken up into clouds of their own, down to a
// kilometre across: as many of them as the map is bright (c). x: cover, with a thin veil round the thick ones; y: how far
// into the cloud. level: how small the detail is on the screen
vec2 cloudsOf(float c, vec2 at, float level) {
  const vec2 A = vec2(46.0, 23.0), B = A * 5.7;
  float n = textureLod(uDetail, at * A, max(level, 0.0)).r * 0.55 + textureLod(uDetail, at * B + 0.37, max(level + 2.51, 0.0)).r * 0.45;
  float deep = c * 1.1 + 0.04 - ((n - 0.5) * 2.3 + 0.5);
  return vec2(max(smoothstep(-0.1, 0.16, deep), 0.3 * smoothstep(-0.45, 0.2, deep)), clamp(0.5 + deep, 0.0, 1.2));
}
// the ground, the sea and the clouds of the maps, seen from above
vec3 earth(vec3 rd, float mu, float far, vec3 n, vec2 uv, Grad g) {
  vec3 over = uEarthRot * n;
  vec2 uvC = vec2(uv.x + uCloudShift, uv.y);
  float sun = dot(n, uSun), facing = max(-dot(n, rd), 0.0);
  vec3 day = textureGrad(uDay, uv, g.dx, g.dy).rgb;
  float zoom = smoothstep(0.4, 2.6, -log2(max(min(length(g.dx * uMapSize), length(g.dy * uMapSize)), 1e-6)));
  // how much of the maps one pixel covers, between its longer and its shorter side
  float across = max(length(g.dx * vec2(2.0, 1.0)), 1e-9), along = max(length(g.dy * vec2(2.0, 1.0)), 1e-9);
  float level = log2(512.0 * 23.0) + mix(log2(min(across, along)), log2(max(across, along)), 0.4);
  if (zoom > 0.0) day *= 1.0 + (textureLod(uDetail, uv * vec2(262.0, 131.0), max(level + 2.51, 0.0)).b - 0.5) * 0.7 * zoom;
  // the cloud here, and a little towards the Sun: that one shades this one, and the ground below it
  vec2 cloud = vec2(0.0), before = vec2(0.0);
  float near = uPuffAmount * (1.0 - smoothstep(50.0, 100.0, far / 0.0004)); // there the clouds are drawn as volumes
  if (near < 1.0) {
    vec3 east = normalize(vec3(over.z, 0.0, -over.x) + 1e-6), north = cross(over, east);
    vec2 toSun = vec2(dot(uSunOver, east) / (2.0 * PI * max(sqrt(1.0 - over.y * over.y), 0.05)), -dot(uSunOver, north) / PI) / max(sun, 0.25);
    toSun *= clamp(2.5 * far / (uHalfMin * uF), 0.0004, 0.0025);
    float c = textureGrad(uClouds, uvC, g.dx, g.dy).r, own = zoom * smoothstep(0.0, 0.05, c);
    cloud = before = vec2(c);
    if (own < 1.0 && sun > -0.1) before = vec2(textureGrad(uClouds, uvC + toSun, g.dx, g.dy).r);
    if (own > 0.0) {
      cloud = mix(cloud, cloudsOf(c, uvC, level), own);
      before = sun > -0.1 ? mix(before, cloudsOf(c, uvC + toSun, level), own) : cloud;
    }
    cloud.x *= 1.0 - near; before.x *= 1.0 - near;
  }

  // sunlight on the ground, and up at the clouds; from space it is shown whiter than it is, as satellites do
  vec3 high = sunAt(1.0012, sun) * uGain, sunlight = mix(vec3(light(high)), high, uVeil);
  high = mix(vec3(light(high)), high, 0.3 + 0.4 * uVeil);
  vec3 sky = vec3(0.35, 0.55, 1.0) * light(high) * 0.06 * smoothstep(-0.1, 0.4, sun);
  // the sea: dark blue, rough with wind, with the Sun's light spread over it
  float ocean = smoothstep(0.02, 0.3, (day.b - max(day.r, day.g)) / (day.r + day.g + day.b + 0.002)) * (1.0 - smoothstep(0.08, 0.2, light(day)));
  vec3 h = normalize(uSun - rd);
  float nh = max(dot(n, h), 0.0), k = nh * nh * (0.055 - 1.0) + 1.0;
  float glint = 0.055 / (PI * k * k) * (0.02 + 0.98 * pow(1.0 - max(dot(h, uSun), 0.0), 5.0)) / (4.0 * max(facing, 0.12));
  vec3 c = mix(day * 0.32, day * 0.4 + vec3(0.0006, 0.0014, 0.0026), ocean) * (sunlight * max(sun, 0.0) * (1.0 - 0.6 * before.x) + sky);
  c += sunlight * glint * ocean * smoothstep(0.0, 0.12, sun) * (1.0 - 0.8 * before.x);
  float dark = 1.0 - smoothstep(-0.2, 0.02, sun);
  if (dark > 0.0) {
    // city lights, and the light of the Moon and the stars
    float lights = max(textureGrad(uNight, uv, g.dx, g.dy).r - 0.07, 0.0);
    c += mix(vec3(1.0, 0.56, 0.24), vec3(1.0, 0.86, 0.66), lights) * pow(lights, 1.6) * 1.8 * dark + (day * 0.02 + 0.001) * vec3(0.5, 0.72, 1.0) * dark;
  }
  // through the air to the camera
  vec3 clear = through(1.0, facing);
  if (uAway.x < TOP) clear = min(clear / max(through(uAway.x, -mu), 1e-4), 1.0);
  clear = pow(clear, vec3(uVeil));
  // the clouds, above most of the haze: bright on the Sun's side of every heap, blue-grey on the other
  float relief = clamp(0.86 + (cloud.y - before.y) * 2.2 + 0.2 * cloud.y, 0.3, 1.35);
  vec3 white = high * (max(sun, 0.0) * 0.25 * relief + 0.012 * smoothstep(-0.06, 0.1, sun)) + sky * 0.45 + vec3(0.0035, 0.005, 0.007) * dark;
  return mix(c * clear, white * mix(vec3(light(clear)), clear, 0.35), pow(cloud.x, 0.85) * 0.97);
}

// at night a deep navy, paler and touched by the city's glow low down
vec3 nightSky(float e) {
  vec3 night = mix(NIGHT_HORIZON, NIGHT_ZENITH, 1.0 - exp(-e * 4.2)) + CITY_GLOW * exp(-e * 10.0);
  return mix(night, vec3(0.02, 0.023, 0.032), gloom() * 0.9) * uNightAir;
}
// the colour of the air as it is shown, this far above the horizon
vec3 tinted(vec3 c, float up) {
  // (this air is drawn deeper than it is, which would turn its edge violet when seen from space)
  float space = smoothstep(3.0, 16.0, uHigh);
  c *= mix(vec3(1.05, 0.96, 1.03), vec3(0.9, 1.2, 1.0), space);
  // nearer to the ground a day's horizon is white with haze, and after sunset the sky overhead is deep blue
  if (space < 1.0) {
    float bright = light(c);
    c = mix(c, bright * vec3(0.97, 1.0, 1.06), 0.6 * exp(-up * 8.0) * smoothstep(0.12, 0.4, uSunUp) * (1.0 - space));
    c = mix(c, bright * vec3(0.5, 0.95, 2.1), 0.8 * smoothstep(0.0, 0.32, up) * smoothstep(0.0, -0.1, uSunUp) * uLow);
    c = mix(c, light(c) * vec3(0.95, 0.99, 1.06), gloom() * 0.92);
  }
  return c;
}

void main() {
  vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uHalfMin;
  vec3 rd = normalize(vec3(p, -uF));
  float pixel = 1.0 / (uHalfMin * uF), mu = dot(rd, uUp);
  vec3 level = rd - uUp * mu;
  vec4 air = domeAt(mu, dot(level, uSunFlat) / max(length(level), 1e-5));
  bool ground = mu < uAway.z;
  float e = mu - uAway.z;               // height above the horizon

  // the point on the ground; where there is none the nearest to it, so that the maps' coordinates run on smoothly
  float rm = uAway.x * mu, far = -rm - sqrt(max(rm * rm - uAway.y, 0.0));
  vec3 n = normalize(uUp * uAway.x + rd * far);
  vec2 uv = lonLat(uEarthRot * n);
  Grad g = gradOf(uv);

  air.rgb = tinted(air.rgb, abs(e));
  vec3 col = air.rgb, bare = col;       // bare: the sky without its stars and its Moon
  if (uNightAir > 0.0) bare += nightSky(max(e, 0.0));
  float cover = 0.0, moonUp = uNightAir * (1.0 - gloom());
  vec2 moonAt = (p - uMoon.xy) / uMoon.z;
  float moonAway = length(moonAt);
  // the clouds close by, as volumes (PUFFS). Where they are thick, what lies behind them need not be worked out
  vec4 k = vec4(0.0);
  if (uPuffAmount > 0.0) {
    if (uPuffMix < 1.0) k = puffs(uPuffs, uPuffDrift.xy, rd);
    if (uPuffMix > 0.0) k = mix(k, puffs(uPuffsNext, uPuffDrift.zw, rd), uPuffMix);
    k *= uPuffAmount;
  }
  // (seen from space, the picture is taken as satellites do it: the blue haze over the ground partly taken out)
  if (ground && k.a < 0.99) {
    col = col * uVeil + earth(rd, mu, far, n, uv, g);
    // from low down the horizon fades into the haze
    if (uHigh < 4.0) col = mix(col, tinted(domeAt(uAway.z + 0.004, dot(level, uSunFlat) / max(length(level), 1e-5)).rgb, 0.0), (1.0 - exp(-far / 0.0075)) * (1.0 - smoothstep(1.0, 4.0, uHigh)));
    col = mix(col, bare, (1.0 - exp(-far / 0.03)) * uNightAir);
  }
  else if (!ground) {
    col = bare;
    // stars come out where the sky is dark enough
    float seen = air.a * (1.0 - smoothstep(0.0, 0.06, light(air.rgb))) * (1.0 - gloom()) * mix(1.0, smoothstep(0.0, 0.3, e), uNightAir);
    if (moonUp > 0.0) seen *= smoothstep(0.99, 1.03, moonAway) * (1.0 - 0.35 * uMoon.w * uNightAir);
    if (seen > 0.01) col += starlight(rd, pixel) * seen;
    if (uMeteorGlow > 0.0) col += meteor(p) * uNightAir * smoothstep(0.02, 0.2, e);
    if (moonUp > 0.0) {
      float px = 1.0 / (uHalfMin * uMoon.z);                                 // one pixel, in Moon radii
      if (moonAway < 1.0 + px) col += moonFace(moonAt) * smoothstep(1.0 + px, 1.0 - px, moonAway) * moonUp;
      col += vec3(0.7, 0.78, 1.0) * (exp(-max(moonAway - 1.0, 0.0) * 1.7) * 0.05 + 0.03 / (1.0 + moonAway * moonAway * 0.16)) * uMoon.w * moonUp;
    }
  }

  // these clouds lit by the Sun and by the sky, with the air in front of them
  cover = k.a;
  if (k.a > 0.004) {
    vec3 part = k.rgb / k.a;
    float direct = part.r / 0.55, haze = clamp(part.b, 0.0, 1.0);
    vec3 c = vSun * direct * (0.2 + 0.22 * smoothstep(0.0, 0.25, uSunUp)) + vSky * part.g;
    // a closed layer is grey all over, with heavier and lighter rolls and rags, darker when it rains
    float rolls = 1.0;
    if (gloom() > 0.0) {
      vec3 right = normalize(vec3(1.0, 0.0, 0.0) - uUp * uUp.x);
      float slant = 1.0 / (max(mu, 0.0) + 0.09), level = log2(512.0 * pixel * slant * slant);
      vec2 q = vec2(dot(rd, right), dot(rd, cross(uUp, right))) * slant + uWind * 2500.0;
      float big = cloudy(q * vec2(0.05, 0.085), level - 3.6);
      float small = cloudy(q * vec2(0.17, 0.26) + big * 0.09 + uTime * 0.0003, level - 2.0);
      float rags = textureLod(uDetail, q * vec2(0.31, 0.47) + small * 0.06, max(level - 1.1, 0.0)).r;
      rolls = 1.0 + ((big - 0.5) * 1.5 + (small - 0.5) * 1.15 + (rags - 0.5) * 0.5) * (1.0 - haze);
      vec3 grey = (vec3(0.95, 0.99, 1.06) * light(vSky) * 1.35 + light(vSun) * 0.025) * (0.4 + 0.8 * part.g + 0.35 * direct) * rolls * (1.0 - 0.45 * max(uAir.y, uAir.z * 0.3));
      c = mix(c, grey, gloom());
    }
    // at night they are dark shapes, lit from below by the city and from above by the Moon
    c += (mix(CITY_GLOW * 0.3, vec3(0.0), part.g) + vec3(0.012, 0.017, 0.032) * (0.35 + 0.65 * part.g)) * uNightAir * (1.0 - 0.3 * gloom());
    c += vec3(0.03, 0.033, 0.043) * rolls * rolls * gloom() * uNightAir;
    c += vec3(0.62, 0.72, 0.95) * (sqrt(direct) * (0.075 + 0.3 * exp(-moonAway * 0.34)) + 0.03 * part.g) * uMoon.w * moonUp;
    c += vec3(0.55, 0.62, 0.8) * uFlash * (0.4 + 0.6 * part.g);
    c = c * (1.0 - haze * (1.0 - air.a)) + air.rgb * haze;
    if (uNightAir > 0.0) c = mix(c, bare, haze * 0.8 * uNightAir);
    col = mix(col, c, k.a);
  }

  // the Sun: its disc only where the Earth is not in front, and its glare in the camera's lens, over everything
  float off = length(rd - uSun);
  if (off < 0.9) {
    float sharp = 1.0 - gloom() - uAir.w;
    if (!ground && sharp > 0.0) {
      float low = uAway.x * sqrt(max(1.0 - mu * mu, 0.0));
      vec3 rim = through(max(low, 1.0), 0.0), clear = uAway.x < TOP ? through(uAway.x, mu) : low < TOP ? rim * rim : vec3(1.0);
      col += clear * smoothstep(0.0118, 0.0074, off) * 24.0 * sharp;
    }
    float glare = 0.0014 / (off * off + 0.00025) * (1.0 - smoothstep(0.1, 0.9, off));
    // faint rays, from the edges of the lens's opening
    vec2 way = p - uSun.xy / -uSun.z * uF;
    float ray = pow(abs(cos(atan(way.y, way.x) * 4.0 + 0.5)), 160.0);
    glare += ray * 0.0005 / (off * off + 0.0016) * (1.0 - smoothstep(0.06, 0.3, off));
    col += vSunSeen * glare * max(sharp, 0.0) * mix(1.0, 0.4, uLow);
  }

  // fog, rain and snow in front of everything
  float bright = mix(0.12, 1.0, smoothstep(-0.12, 0.2, uSunUp));
  col = mix(col, vec3(0.36, 0.39, 0.43) * bright * bright, uAir.w * (0.72 + 0.2 * cloudy(p * 0.09 + uTime * 0.002, 0.0)));
  if (uAir.y > 0.0) col += vec3(0.62, 0.7, 0.82) * bright * rain(p, uAir.y);
  if (uAir.z > 0.0) col = mix(col, vec3(0.95, 0.97, 1.0) * max(bright, 0.35), snow(p, uAir.z));
  col += vec3(0.16, 0.19, 0.27) * uFlash;

  // as a camera set to daylight sees it: what the Sun lights is white
  col = shown(col * mix(vec3(0.95, 1.0, 1.1), vec3(1.0), smoothstep(3.0, 16.0, uHigh)));
  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0; // dither: no banding in the dark gradients
  outColor = vec4(col, cover);                       // the clouds' cover, for what flies behind them (sky-life.ts)
}`;

/** Once: a tile of finer structure than the maps have, that repeats without a seam. r: heaped clouds, g: soft clouds, b: ground. */
export const DETAIL = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
float hash(vec2 p, float n) { p = mod(p, n) + n * 1.7; vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 x, float n) {
  x *= n;
  vec2 i = floor(x), f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i, n), hash(i + vec2(1, 0), n), f.x), mix(hash(i + vec2(0, 1), n), hash(i + vec2(1, 1), n), f.x), f.y);
}
float fbm(vec2 x, float n) { float s = 0.0, a = 0.52; for (int i = 0; i < 6; i++) { s += a * noise(x, n); n *= 2.0; a *= 0.5; } return s; }
void main() {
  vec2 x = gl_FragCoord.xy / 512.0, bent = x + vec2(fbm(x, 5.0), fbm(x + 0.37, 5.0)) * 0.16;
  float heaps = 0.0, a = 0.5, n = 7.0;
  for (int i = 0; i < 6; i++) { heaps += a * (1.0 - abs(2.0 * noise(bent + 0.13 * float(i), n) - 1.0)); n *= 2.0; a *= 0.52; }
  outColor = vec4(heaps * 0.95, fbm(bent, 6.0), fbm(x + 0.61, 24.0), 1.0);
}`;

/** The kept sky (space-scene.ts) onto the screen, pixel by pixel. */
export const COPY = /* glsl */ `#version 300 es
precision highp float;
uniform highp sampler2D uSky;
out vec4 outColor;
void main() { outColor = vec4(texelFetch(uSky, ivec2(gl_FragCoord.xy), 0).rgb, 1.0); }`;

/**
 * The clouds close by, as real volumes, seen from above, from among them and from below: a ray through each pixel
 * collects cloud and the light that gets through to it. Long strides through clear air, short ones in and around cloud,
 * so the detail is where it can be seen. Drawn into pictures of their own, a strip per frame (space-scene.ts), and
 * coloured in the picture above. Out: direct light, light from the sky, haze in front (all times cover), cover.
 * Lengths: 1 is the height of the clouds' flat undersides.
 */
export const PUFFS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uGrain;  // 256 px of random values; green is red moved by (37, 239), so one look-up spans two layers
uniform vec2 uRes;
uniform float uHalfMin, uF, uHigh, uCover, uChurn, uGrit; // the camera's height; uGrit: another grain for every picture
uniform vec2 uPassed;      // clouds that are only there for a take-off to fly through: how much of uCover that is, and how far away they are to be seen
uniform vec3 uUp, uLight;
uniform vec2 uWind;
uniform float uHazy;       // how fast far clouds fade into the air: less so high up
uniform float uQuick;      // 1 while the camera moves: simpler shading does then
out vec4 outColor;
const float CURVE = 0.0002;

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
float mass(vec3 p, float height, float need) {
  return 0.36 * noise(vec3(p.x, p.y * 0.4, p.z) * 0.42 + 9.0) + 0.36 * noise(TURN * p * 1.25) - need - 0.32 * height * (1.0 - 0.6 * smoothstep(0.7, 1.0, uCover));
}
// what the big shapes have to exceed. From above one sees far enough to tell that the clouds gather in fields, with open sea between
float needed(vec3 p) {
  float need = mix(0.74, 0.2, uCover);
  if (uHigh > 1.0) need -= (noise(vec3(p.x * 0.045, 3.0, p.z * 0.045)) + 0.5 * noise(vec3(p.x * 0.13, 7.0, p.z * 0.13)) - 0.78) * min(uHigh - 1.0, 1.0) * 0.85;
  return need;
}
// Detail finer than the ray's strides would turn into noise. Nobody walks round these clouds, so the fine detail is drawn
// out along every line of sight: as sharp as ever on the screen, and slow enough for the strides to follow.
vec3 along(vec3 p) {
  vec3 at = vec3(uWind.x, uHigh - 1.0, uWind.y), v = p - at;
  return v * pow(3.0 / max(length(v), 0.05), 0.55) + at;
}
// the heaps and wisps are cut out of the big shapes, more at the edges than inside; below 0 outside the cloud
float density(vec3 p, float height, float m, float fine) {
  vec3 q = p + vec3(0.0, -uChurn, 0.0);
  q = TURN * q;
  float n = m + 0.17 * heaps(q * 2.6) + 0.02;
  if (fine >= 0.0) {
    q = along(p) - vec3(0.0, uChurn, 0.0);
    q = TURN * q + 0.03 * (noise(q * 5.0 + 3.0) - 0.5);
    n += 0.1 * heaps(q * 5.7 + 4.0);
    if (n + 0.1 < 0.0) return n * 11.0;
    n += 0.075 * heaps(q * 12.9 + 7.0) - 0.035;
    if (fine > 0.0) n += fine * (0.065 * heaps(q * 27.0) + 0.045 * heaps(q * 58.0 + 5.0) + 0.02 * noise(q * 127.0));
    n += 0.05 * (1.0 - fine) - 0.014;
  } else n += 0.075;
  return n * 11.0;
}
float shade(vec3 p, float height, vec3 sun, float need, float d, float fine) {
  vec3 q = p + sun * d;
  float h = height + sun.y * d / THICK;
  if (h > 1.0) return 0.0;
  return clamp(density(q, h, mass(q, h, need), fine), 0.0, 1.0) * profile(h);
}
// how much cloud there is in a stride, from what is found at its two ends: where the cloud's edge lies between them is worked out, or it would be ragged
float within(float a, float b) {
  if (b > 0.0) return a > 0.0 ? 0.5 * (min(b, 1.0) + min(a, 1.0)) : 0.5 * min(b, 1.0) * b / (b - a);
  return a > 0.0 ? 0.5 * min(a, 1.0) * a / (a - b) : 0.0;
}
// random, but unlike for the pixels next to it: where the strides show through, this grain is finer than any other
float roll(vec2 p) { return textureLod(uGrain, (p + 0.5) / 256.0, 0.0).x; }
float grit(vec2 p) { return roll(p) - 0.25 * (roll(p + vec2(1.0, 0.0)) + roll(p - vec2(1.0, 0.0)) + roll(p + vec2(0.0, 1.0)) + roll(p - vec2(0.0, 1.0))) + 0.5; }
void main() {
  vec2 s = (gl_FragCoord.xy - 0.5 * uRes) / uHalfMin;
  vec3 rd = normalize(vec3(s, -uF));
  vec3 right = normalize(vec3(1.0, 0.0, 0.0) - uUp * uUp.x), ahead = cross(uUp, right);
  mat3 world = transpose(mat3(right, uUp, ahead));
  rd = world * rd;
  vec3 sun = world * uLight;
  sun = normalize(vec3(sun.x, max(sun.y, 0.12), sun.z));
  outColor = vec4(0.0);
  // where the ray enters the layer and leaves it; the layer curves down with the Earth, by CURVE times the distance squared
  float e = rd.y, low = 1.0 - uHigh, top = low + THICK, atLow = e * e + 4.0 * CURVE * low, atTop = e * e + 4.0 * CURVE * top;
  float t = 0.0, end = 2.0 * top / (e + sqrt(max(atTop, 0.0)));
  if (low > 0.0) {                                 // from below
    if (e < -2.0 * sqrt(CURVE * uHigh)) return;    // that way is the ground
    t = 2.0 * low / (e + sqrt(atLow));
  } else {
    if (top < 0.0) {                               // from above
      if (e >= 0.0 || atTop <= 0.0) return;
      t = -2.0 * top / (sqrt(atTop) - e);
    }
    if (e < 0.0) end = atLow > 0.0 ? -2.0 * low / (sqrt(atLow) - e) : (sqrt(max(atTop, 0.0)) - e) / (2.0 * CURVE);
  }
  float reach = low > 0.0 ? 40.0 : mix(45.0, 105.0, smoothstep(1.6, 4.0, uHigh)), faint = 1.0 - smoothstep(reach * 0.62, reach, t);
  end = min(end, reach);
  if (t >= end) return;
  float widest = max(0.13, (end - t) / 9.0);       // enough strides to find the clouds in a steep crossing
  float jitter = fract(uGrit + grit(gl_FragCoord.xy));
  t += min(0.09 + 0.045 * t, widest) * jitter;
  float clear = 1.0, direct = 0.0, sky = 0.0, haze = 0.0;
  float mu = dot(rd, sun);
  // cloud throws light mostly onwards, some back
  float phase = 0.6 + 1.5 * pow(max(mu, 0.0), 9.0) + 0.35 * pow(max(mu, 0.0), 3.0) + 0.2 * max(-mu, 0.0);
  float away = length(rd.xz);
  bool close = false;                              // at or in a cloud: short strides
  int missed = 0;
  float before = -1.0, need = 0.0;                 // what the last short stride found
  for (int i = 0; i < 110; i++) {
    if (t >= end) break;
    float height = (t * (e + CURVE * t) - low) / THICK, stride = min(0.09 + 0.045 * t, widest);
    vec3 p = vec3(rd.x * t + uWind.x, height * THICK, rd.z * t + uWind.y);
    if (!close) need = needed(p);
    float m = mass(p, height, need);
    if (m + 0.32 < 0.0) {
      if (close && ++missed > 2) close = false;
      before = -1.0;
      t += close ? stride * 0.2 : stride;
      continue;
    }
    if (!close) { close = true; t -= stride * 0.8; continue; } // it may have begun within the last long stride
    missed = 0;
    float fine = (1.0 - smoothstep(6.0, 16.0, t)) * (1.0 - uQuick), dt = stride * 0.2;
    float found = density(p, height, m, fine), p0 = profile(height);
    float d = within(before, found);
    // (with that much less cover, needed() would be higher, and what is found lower by as much)
    if (uPassed.x > 0.0) d = max(within(before - uPassed.x * 5.94, found - uPassed.x * 5.94), d * (1.0 - smoothstep(0.45, 1.2, away * t / uPassed.y)));
    d *= p0;
    before = found;
    if (d > 0.004) {
      // how much cloud lies between here and the Sun: lumps close by, then the whole body
      float near, body;
      if (uQuick > 0.5) { near = shade(p, height, sun, need, 0.07, 0.0) * 0.15; body = shade(p, height, sun, need, 0.36, -1.0) * 0.54; }
      else {
        near = shade(p, height, sun, need, 0.035, fine) * 0.05 + shade(p, height, sun, need, 0.1, fine) * 0.1;
        body = shade(p, height, sun, need, 0.24, -1.0) * 0.2 + shade(p, height, sun, need, 0.52, -1.0) * 0.34;
      }
      float tau = near * 20.0 + body * 9.0;
      float through = 0.72 * exp(-tau) + 0.2 * exp(-tau * 0.32) + 0.08 * exp(-tau * 0.08);
      float powder = 1.0 - 0.5 * exp(-d * 4.0);
      float kept = exp(-d * dt * 21.0), here = clear * (1.0 - kept);
      direct += here * through * powder * phase;
      sky += here * (0.26 + 0.74 * smoothstep(0.0, 0.8, height)) * (1.0 - 0.45 * near * 6.6);
      haze += here * (1.0 - exp(-t * uHazy));
      clear *= kept;
      if (clear < 0.03) { clear = 0.0; break; }
    } else dt = max(dt * 1.5, -0.045 * found); // the further from any cloud, the longer the stride
    t += dt;
  }
  float cover = (1.0 - clear) * faint;
  outColor = vec4(direct * 0.55, sky, haze, 1.0 - clear) * (cover / max(1.0 - clear, 1e-3));
  // rounded up or down at random: the picture has 256 steps, which would show as contour lines in dark clouds
  if (cover > 0.02) outColor.rg += vec2(jitter - 0.5, 0.5 - jitter) / 255.0;
}`;
