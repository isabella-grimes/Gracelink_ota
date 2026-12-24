/**
 * Shaders for the sea on the home page (coast.ts). Three programs, all full-screen triangles:
 *
 * 1. NOISE, once: a big tile (1024 or 2048 px) of ready-made noise and foam net, so the picture itself only looks things up.
 * 2. RIPPLES, every frame: a small tile of the sea's surface, the sum of WAVES sine waves that each travel at
 *    their true speed (coast.ts). Its smaller copies (mipmaps) keep how rough the water is, so the light on
 *    far water is soft instead of flickering.
 * 3. SEA, every frame: the picture. The viewer stands 1 unit above the water. A pixel u to the side and v below
 *    the horizon looks along (u, -v, 1): it meets flat water at the distance 1 / v, and v = 1 is the shoreline.
 *    Breakers are real heights that the line of sight is followed into; what it meets is lit with the sky's
 *    reflection, the light in the water, the Sun's or Moon's glitter, and foam.
 *
 * Colours come as screen colours (sRGB) from coast.ts; light is added up in linear light (squares).
 */
export const WAVES = 40;

export const VERTEX = /* glsl */ `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

/** r: rough noise, g: foam net (1 on its threads), b: smooth noise (8 cells across), a: fine grain. Repeats without a seam. */
export const NOISE = /* glsl */ `#version 300 es
precision highp float;
uniform float uTileSize;
out vec4 outColor;
float hash(vec2 p, float n) { p = mod(p, n) + n * 1.7; vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p, float n) { return vec2(hash(p, n), hash(p + 0.37, n)); }
float noise(vec2 x, float n) {
  x *= n;
  vec2 i = floor(x), f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i, n), hash(i + vec2(1, 0), n), f.x), mix(hash(i + vec2(0, 1), n), hash(i + vec2(1, 1), n), f.x), f.y);
}
float fbm(vec2 x, float n) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { s += a * noise(x, n); n *= 2.0; a *= 0.52; }
  return s;
}
// thin walls between bubbles of all sizes
float net(vec2 x, float n) {
  x *= n;
  vec2 c = floor(x), f = fract(x);
  float d1 = 9.0, d2 = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 o = vec2(i, j), r = o + hash2(c + o, n) - f;
    float d = length(r);
    if (d < d1) { d2 = d1; d1 = d; } else d2 = min(d2, d);
  }
  return 1.0 - smoothstep(0.0, 0.42, d2 - d1);
}
void main() {
  vec2 x = gl_FragCoord.xy / uTileSize;
  vec2 warp = vec2(fbm(x, 5.0), fbm(x + 0.43, 5.0)) * 0.22;
  vec2 fine = vec2(noise(x, 40.0), noise(x + 0.21, 40.0)) * 0.012;
  vec2 y = x + warp + fine;
  float foam = 0.42 * net(y, 7.0) + 0.29 * net(y + 0.3, 17.0) + 0.18 * net(y + 0.7, 41.0) + 0.11 * net(y + 0.13, 101.0);
  foam = clamp(foam * 0.85 + 0.55 * (fbm(x + 0.17, 9.0) - 0.42), 0.0, 1.0);
  outColor = vec4(fbm(x, 6.0), foam, noise(x + 0.09, 8.0), fbm(x + 0.61, 48.0));
}`;

/** rg: slope, b: height, a: slope squared; written as 0..1 so that it also fits an 8-bit tile. */
export const RIPPLES = /* glsl */ `#version 300 es
precision highp float;
uniform float uTileSize;
uniform vec4 uWaves[${WAVES}]; // whole numbers of waves across and along the tile, steepness, phase
out vec4 outColor;
void main() {
  vec2 x = gl_FragCoord.xy / uTileSize * 6.2831853;
  vec2 slope = vec2(0.0);
  float height = 0.0;
  for (int i = 0; i < ${WAVES}; i++) {
    vec4 w = uWaves[i];
    float a = dot(w.xy, x) + w.w, k = length(w.xy);
    // crests sharper than troughs, as on real water
    float s = sin(a), c = cos(a), sharp = exp(0.55 * (s - 1.0)) * 1.3;
    slope += w.xy / k * w.z * c * sharp;
    height += w.z / k * s;
  }
  outColor = vec4(slope * 0.5 + 0.5, height * 0.5 + 0.5, dot(slope, slope) * 0.5);
}`;

export const SEA = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uNoise, uRipples;
uniform vec2 uSize;       // picture size, CSS pixels
uniform float uPx;        // drawing-buffer pixels per CSS pixel
uniform float uFade;      // the haze fades in over this many pixels from the top
uniform float uHorizon;   // the horizon, pixels from the top
uniform float uSea;       // pixels from the horizon to the shoreline
uniform float uFoot;      // where the footer starts, pixels from the top
uniform float uTime;      // seconds
uniform float uTide;      // breakers that have come in (their spacing is 1)
uniform float uWave;      // breaker height, 1 in a breeze
uniform vec3 uFall;       // rain, snow, fog
uniform float uSlant;     // how much the wind leans the rain
uniform vec4 uGlint;      // sunlight or moonlight: colour, strength
uniform vec3 uLight;      // direction to the Sun or the Moon
uniform vec3 uHaze, uSky, uDeep, uFace, uSand, uFoam;
out vec4 outColor;

vec3 lin(vec3 c) { return c * c; }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
// smooth noise with cells of size 1
float soft(vec2 x) { return textureLod(uNoise, x * 0.125, 0.0).b; }

// ---------- rain and snow in front ----------
float rain(vec2 p, float scale, float speed, float seed) {
  p.x += p.y * uSlant;
  vec2 g = vec2(p.x * scale, p.y * scale * 0.11);
  float column = floor(g.x);
  g.y += uTime * speed + hash12(vec2(column, seed)) * 17.0;
  float h = hash12(vec2(column, floor(g.y)) + seed);
  vec2 f = fract(g);
  float line = smoothstep(0.05, 0.0, abs(f.x - 0.2 - 0.6 * hash12(vec2(floor(g.y), column + seed))));
  return line * smoothstep(0.0, 0.45, f.y) * smoothstep(0.62, 0.5, f.y) * step(h, 0.25 + 0.6 * uFall.x);
}
float snow(vec2 p, float scale, float speed, float seed) {
  p.x += p.y * uSlant;
  vec2 g = p * scale + vec2(sin(uTime * 0.7 + p.y * 3.0 + seed) * 0.25, uTime * speed);
  vec2 cell = floor(g);
  float size = 0.06 + 0.1 * hash12(cell + seed * 1.7);
  return smoothstep(size, size * 0.3, length(fract(g) - 0.25 - 0.5 * hash22(cell + seed))) * step(hash12(cell + seed * 2.3), 0.3 + 0.6 * uFall.y);
}

// ---------- breakers ----------
const float GAP = 2.1;    // distance between two breakers
const int STEPS = 22;

// how far each stretch of a breaker runs ahead of the others
float bend(float x) { return 0.30 * sin(x * 0.42 + 0.9) + 0.15 * sin(x * 1.07 + 4.0) + 0.07 * sin(x * 2.3 + 1.0) + 0.03 * sin(x * 5.1 + 2.0); }

struct Breaker { float d, near, id, tall, brk; }; // distance behind its crest, of the crest from the shore, number, height, how far it has broken

float swell(vec2 p, out Breaker b) {
  float lead = bend(p.x), s = (p.y - 1.0 + lead) / GAP + uTide, n = floor(s + 0.5);
  b.d = (s - n) * GAP;
  b.near = (n - uTide) * GAP - lead;
  b.id = mod(n, 251.0);
  vec4 t = textureLod(uNoise, vec2(p.x * 0.085 + b.id * 0.1371, b.id * 0.2713), 0.0);
  float hump = smoothstep(0.2, 0.8, t.b);
  float far = max(0.0, b.near - 1.1) / 2.3;
  float shoal = b.near > 1.1 ? mix(0.035, 0.31, 1.0 / (1.0 + far * far)) : 0.31 * smoothstep(-0.55, 1.1, b.near);
  b.tall = uWave * shoal * (0.42 + 0.66 * hump) * (1.0 - smoothstep(18.0, 30.0, p.y));
  b.brk = smoothstep(0.34, 0.72, hump * 0.5 + (t.r - 0.45) * 0.5 + 0.8 * (1.0 - smoothstep(0.1, 2.3, b.near)) - 0.14 + (uWave - 1.0) * 0.22) * (1.0 - smoothstep(6.0, 11.0, p.y));
  // steep in front, more so near the shore; gentle behind
  float width = b.d < 0.0 ? mix(0.42, 0.15 + 0.1 * b.brk, smoothstep(4.5, 1.2, b.near)) : 0.52;
  float e = b.d / width, h = b.tall * exp(-e * e);
  // tumbling water is lumpy
  if (b.brk > 0.05 && b.d < 0.45) h += b.brk * b.tall * smoothstep(0.02, 0.4, h / max(b.tall, 0.01)) * 0.42 * (textureLod(uNoise, vec2(p.x * 0.62, b.d * 0.6 - uTime * 0.16 + b.id * 0.31), 0.0).r - 0.45);
  return h;
}

// ---------- the surface ----------
vec4 ripple(vec2 p, float size, float turn, vec2 foot) {
  float c = cos(turn), s = sin(turn);
  mat2 m = mat2(c, s, -s, c);
  vec4 t = textureGrad(uRipples, m * p / size, m * vec2(foot.x, 0.0) / size, m * vec2(0.0, foot.y) / size);
  vec2 slope = t.xy * 2.0 - 1.0;
  return vec4(slope * m, t.z - 0.5, max(0.0, t.w * 2.0 - dot(slope, slope)));
}

vec3 skyAt(vec3 r) {
  float up = clamp(r.y, 0.0, 1.0);
  vec3 c = mix(lin(uHaze), lin(uSky), smoothstep(0.0, 0.45, up));
  // clouds, broken up by the waves
  return c * (0.86 + 0.3 * textureLod(uNoise, r.xz / (0.35 + up) * 0.09 + 0.3, 3.0).r);
}

// foam: more of the net shows as cover grows, until it closes
float lace(vec2 p, vec2 foot, float cover) {
  float n = textureGrad(uNoise, p, vec2(foot.x, 0.0), vec2(0.0, foot.y)).g;
  float m = textureGrad(uNoise, p.yx * 2.7 + 0.4, vec2(0.0, foot.x) * 2.7, vec2(foot.y, 0.0) * 2.7).g;
  float k = n * 0.68 + m * 0.32, edge = 0.86 - cover * 0.92;
  return smoothstep(edge, edge + 0.3, k) * smoothstep(0.0, 0.12, cover);
}

vec3 water(float u, float v, float px) {
  float zFlat = 1.0 / max(v, 0.0025), z = zFlat, h = 0.0;
  Breaker b;
  if (v > 0.028) {
    // follow the line of sight down into the waves
    float top = uWave * mix(0.44, 0.15, smoothstep(2.5, 7.0, zFlat));
    float z0 = (1.0 - top) / v, za = z0, ga = top;
    float dz = (zFlat - z0) / float(STEPS);
    for (int i = 1; i <= STEPS; i++) {
      float zb = z0 + dz * float(i), gb = 1.0 - v * zb - swell(vec2(u * zb, zb), b);
      if (gb <= 0.0 || i == STEPS) {
        // between the last two steps: where the line crosses the surface
        for (int j = 0; j < 3; j++) {
          float zm = mix(za, zb, clamp(ga / max(ga - gb, 1e-5), 0.05, 0.95)), gm = 1.0 - v * zm - swell(vec2(u * zm, zm), b);
          if (gm > 0.0) { za = zm; ga = gm; } else { zb = zm; gb = gm; }
        }
        z = mix(za, zb, clamp(ga / max(ga - gb, 1e-5), 0.0, 1.0));
        break;
      }
      za = zb; ga = gb;
    }
  }
  vec2 p = vec2(u * z, z);
  h = swell(p, b);
  vec2 foot = vec2(z * px, z * z * px); // what one pixel covers on the water
  Breaker q;
  float e = 0.012 + foot.x;
  vec2 lean = vec2(swell(p + vec2(e, 0.0), q) - h, swell(p + vec2(0.0, e), q) - h) / e;
  lean *= 1.0 - smoothstep(14.0, 30.0, z);
  float steep = length(lean);
  foot.y = min(foot.y, foot.x / max(0.12, min(1.0, v + steep)));

  float wind = 0.75 + 0.25 * uWave;
  // the skin of the water, laid out along a wave's steep face (from above it would look stretched there)
  float rise = b.d < 0.0 ? h : b.tall * (1.0 - smoothstep(0.0, 1.05, b.d));
  p.y += rise * 1.25;
  vec2 drift = vec2(uTime * 0.012, -uTime * 0.03);
  vec4 r1 = ripple(p + drift, 3.7, 0.35, foot), r2 = ripple(p - drift.yx, 1.31, -0.6, foot), r3 = ripple(p + drift * 2.0, 0.47, 1.1, foot), r4 = ripple(p - drift * 1.5, 0.17, 0.2, foot);
  float calm = 1.0 - 0.45 * smoothstep(1.4, 0.9, z);
  vec3 weigh = vec3(0.62, 0.62, 0.5) * wind * calm;
  vec2 slope = lean + r1.xy * weigh.x + r2.xy * weigh.y + r3.xy * weigh.z + r4.xy * 0.34 * wind;
  float rough = r1.w * weigh.x * weigh.x + r2.w * weigh.y * weigh.y + r3.w * weigh.z * weigh.z + r4.w * 0.115 * wind * wind + 0.0012;

  vec3 look = normalize(vec3(u, -v, 1.0));
  // far off, only the sides of the waves that face the viewer are seen
  slope.y -= 0.32 * sqrt(rough) * (1.0 - smoothstep(0.0, 0.3, v));
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  float facing = max(0.02, -dot(n, look));
  n = normalize(n - look * max(0.0, 0.02 + dot(n, look)));
  float sigma = sqrt(rough);
  float mirror = 0.02 + 0.98 * pow(1.0 - facing, 5.0 * exp(-2.0 * sigma)) / (1.0 + 14.0 * pow(sigma, 1.5));

  vec3 r = reflect(look, n);
  r.y = abs(r.y) + 0.25 * sigma;
  vec3 sky = skyAt(normalize(r));

  // light coming back out of the water: green where a wave is thin enough to shine through, sand where it is shallow
  float thin = smoothstep(0.35, 1.0, h / max(b.tall, 0.02)) * smoothstep(0.03, 0.2, b.tall);
  float glow = clamp(thin * (0.55 + 0.6 * smoothstep(0.15, 0.9, -lean.y + 0.35)) + 0.25 * smoothstep(0.05, 0.5, v), 0.0, 1.0);
  vec3 body = mix(lin(uDeep), lin(uFace) * 1.18, glow);
  body *= 0.9 + 0.5 * r1.z + 0.35 * r2.z;
  float depth = max(0.0, z - 0.88) * 0.17 + h;
  vec3 bed = lin(uSand) * vec3(0.5, 0.52, 0.48) * (0.85 + 0.3 * textureGrad(uNoise, p * 0.7, vec2(foot.x * 0.7, 0.0), vec2(0.0, foot.y * 0.7)).r);
  body = mix(bed, body, 1.0 - exp(-depth * 9.0));
  vec3 col = mix(body, sky, mirror);

  // glitter: the share of the surface that is tilted just so that it mirrors the light into the eye
  vec3 half_ = normalize(uLight - look);
  vec2 need = -half_.xz / max(half_.y, 0.05) - slope;
  float spread = rough * 1.1 + 0.0011;
  float glint = exp(-dot(need, need) / (2.0 * spread)) / (6.28 * spread);
  glint *= glint / (glint + 16.0); // near by, single bright sparkles instead of pale patches
  col += lin(uGlint.rgb) * uGlint.a * min(glint * 0.7, 40.0) * (0.05 + mirror);

  // ---------- foam ----------
  float up = h / max(b.tall, 0.02);
  float crest = b.brk * smoothstep(0.1, 0.55, up + 0.35 * step(b.d, 0.0)) * smoothstep(-0.62, -0.2, b.d) * (1.0 - smoothstep(0.02, 0.3, b.d));
  float trail = b.brk * step(0.0, b.d) * exp(-b.d * 1.15);
  // the wave before this one left foam too
  float left = smoothstep(2.6, 0.2, z - 1.0) * (0.34 + 0.22 * soft(p * vec2(0.5, 0.8) + 3.0));
  float horses = smoothstep(1.0, 1.5, uWave) * smoothstep(0.66, 0.82, soft(vec2(p.x * 0.9, p.y * 0.6 + uTime * 0.12))) * smoothstep(3.0, 6.0, z) * 0.7;
  float cover = clamp(max(max(crest * 1.25, trail * 0.86), max(left, horses)), 0.0, 1.0);
  if (cover > 0.01) {
    vec2 at = p * vec2(0.29, 0.36) + slope * 0.012 + vec2(b.id * 0.0, uTime * 0.004);
    vec2 f = foot * vec2(0.29, 0.36);
    float open = lace(at, f, cover);
    // it floats on the water: lit along one side, with its shadow in the water on the other
    float beside = lace(at + vec2(0.0024, -0.0034), f, cover);
    col *= 1.0 - 0.3 * beside * (1.0 - open);
    // thick foam in the breaking part, tumbling down the face
    // (laid out along the face, not from above, or it would look stretched on the steep front)
    vec2 roll = vec2(p.x * 0.7, b.d * 0.8 + rise * 0.95 + uTime * 0.14 + b.id * 0.37);
    vec2 rf = vec2(foot.x * 0.75);
    // heaps, and smaller heaps on them, each a bit slower or faster than the other
    vec2 roll2 = roll * 3.3 + vec2(0.37, uTime * 0.09);
    vec4 at0 = textureGrad(uNoise, roll, vec2(rf.x, 0.0), vec2(0.0, rf.y)), at1 = textureGrad(uNoise, roll2, vec2(rf.x * 3.3, 0.0), vec2(0.0, rf.y * 3.3));
    float lump = at0.r, knob = at1.r, cells = at0.g * 0.55 + at1.g * 0.45; // threads of bubbles, big and small
    float lump2 = textureGrad(uNoise, roll + vec2(0.010, -0.017), vec2(rf.x, 0.0), vec2(0.0, rf.y)).r;
    float knob2 = textureGrad(uNoise, roll2 + vec2(0.012, -0.02), vec2(rf.x * 3.3, 0.0), vec2(0.0, rf.y * 3.3)).r;
    float thick = smoothstep(0.44, 0.78, crest * 1.12 + (lump - 0.45) * 0.8 + (cells - 0.4) * 0.75) * smoothstep(0.02, 0.22, crest);
    float white = max(open * 0.9, thick);
    float relief = clamp(0.58 + (lump - lump2) * 3.6 + (knob - knob2) * 1.5, 0.0, 1.0);
    float bubbles = textureGrad(uNoise, p * 1.9, vec2(foot.x * 1.9, 0.0), vec2(0.0, foot.y * 1.9)).a;
    float shine = mix(0.74 + 0.5 * clamp(open - beside, -0.4, 0.6), mix(0.56, 1.08, relief) * (0.74 + 0.3 * smoothstep(0.12, 0.62, cells)), thick);
    vec3 lit = lin(uFoam) * shine * (0.78 + 0.46 * bubbles) * (0.86 + 0.14 * clamp(up, 0.0, 1.0));
    // foam in the shade of the crest takes the water's colour
    lit = mix(lit, lin(uFace) * 0.9 + lit * 0.35, 0.3 * (1.0 - thick));
    col = mix(col, lit, white);
  }
  return col;
}

// how far up the sand the wash of the wave that broke f ago has run
float wash(float f) { return smoothstep(0.0, 0.3, f) * (1.0 - smoothstep(0.34, 1.0, f)); }

void main() {
  float y = uSize.y - gl_FragCoord.y / uPx;
  float v = (y - uHorizon) / uSea, u = (gl_FragCoord.x / uPx - uSize.x * 0.5) / uSea;
  float px = 1.0 / (uSea * uPx);
  float alpha = smoothstep(0.0, uFade, y);
  vec3 col = lin(uHaze);

  if (v > 0.0) {
    // the shoreline: two washes, half a wave apart, each with its own reach along the beach
    float bay = (soft(vec2(u * 1.4, 4.0)) - 0.5) * 0.06;
    float t = uTide + bend(u) / GAP, f1 = fract(t), f2 = fract(t + 0.5);
    float n1 = mod(floor(t), 251.0), n2 = mod(floor(t + 0.5), 251.0);
    float reach = min(1.0, 0.75 + 0.25 * uWave);
    float run = max(wash(f1) * (0.3 + 0.8 * soft(vec2(u * 1.7 + n1 * 3.7, n1))), 0.7 * wash(f2) * (0.3 + 0.8 * soft(vec2(u * 2.1 + n2 * 5.1, n2 + 40.0)))) * reach;
    float ragged = (texture(uNoise, vec2(u * 1.3, 0.13 + run * 0.35)).r - 0.46) * 0.04;
    float shore = 1.0 + bay + 0.15 * run + ragged;
    float wetEdge = 1.175 + bay + (soft(vec2(u * 2.3, 9.0)) - 0.5) * 0.04 + ragged * 0.6;
    float wet = 1.0 - smoothstep(wetEdge - 0.05, wetEdge + 0.006, v);

    vec3 sand = vec3(0.0);
    if (v > 0.84) {
      vec2 g = vec2(u, v * 1.7);
      // dunes a finger high, footprints of the wind, and grain
      float broad = texture(uNoise, g * 0.55).r, small = texture(uNoise, g * 2.6 + 0.3).r, lower = texture(uNoise, g * 2.6 + vec2(0.3, 0.318)).r;
      float grain = texture(uNoise, g * 5.5).a + (hash12(floor(gl_FragCoord.xy / max(1.0, uPx))) - 0.5) * 0.35;
      vec3 dry = lin(uSand) * (1.0 + ((broad - 0.46) * 0.55 + (small - lower) * 1.9 + (grain - 0.46) * 0.5) * (1.0 - 0.45 * smoothstep(uFoot - 40.0, uFoot + 20.0, y)));
      // wet sand is darker, and a mirror where water has just run off
      float film = 1.0 - smoothstep(shore, shore + 0.1, v);
      vec3 damp = lin(uSand) * vec3(0.44, 0.40, 0.36) * (0.85 + (broad - 0.46) * 0.6 + (grain - 0.46) * 0.25);
      damp = mix(damp, mix(lin(uHaze), lin(uSky), 0.5), 0.08 + 0.26 * film);
      sand = mix(dry, damp, wet);
      // a line of dried foam left by an earlier wave
      float old = abs(v - wetEdge - 0.016 - 0.03 * soft(vec2(u * 4.0, 2.0)));
      sand = mix(sand, lin(uFoam) * 0.85, (1.0 - smoothstep(0.001, 0.008, old)) * smoothstep(0.35, 0.6, texture(uNoise, vec2(u * 3.1, v * 4.0)).g) * smoothstep(0.35, 0.6, soft(vec2(u * 3.0, 7.0))) * 0.75);
      // a few pebbles and shells
      vec2 pg = vec2(u, v * 1.6) * 24.0, cell = floor(pg);
      if (y < uFoot && hash12(cell + 3.0) < 0.05) {
        vec2 o = (fract(pg) - 0.3 - 0.4 * hash22(cell)) * vec2(1.0, 1.35);
        float size = 0.05 + 0.1 * hash12(cell + 8.0), away = length(o), ink = px * 24.0;
        sand *= 1.0 - 0.45 * smoothstep(size * 1.8, size * 0.6, length(o - vec2(0.03, 0.06)));
        sand = mix(sand, mix(lin(uSand) * 0.28, lin(uSky) * 0.7, hash12(cell + 5.0) * 0.6) * (1.15 - o.y / size * 0.5), smoothstep(size + ink, size - ink, away));
      }
    }

    float inWater = smoothstep(-1.2, 1.2, (shore - v) / px);
    vec3 beach = sand * (1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.009, v - shore)));
    if (inWater > 0.0) {
      col = v < 1.12 ? water(u, v, px) : sand;
      // the last thin sheet of water lets the sand through
      float sheet = smoothstep(0.86, 1.02, v);
      if (sheet > 0.0) {
        vec2 g = vec2(u * 0.75, v * 1.9 - run * 0.24);
        // it carries small ripples: they bend the light into bright threads on the sand, and mirror the sky
        vec2 flow = vec2(u, v * 1.9 - run * 0.5);
        vec2 tilt = texture(uRipples, flow * 1.3 + vec2(uTime * 0.02, -uTime * 0.05)).xy + texture(uRipples, flow * vec2(2.9, 3.4) - uTime * 0.03).xy - 1.0;
        float threads = texture(uNoise, flow * vec2(0.9, 1.2) + tilt * 0.022 + uTime * 0.006).g;
        vec3 thin = lin(uSand) * vec3(0.5, 0.52, 0.48) * (0.92 + 0.75 * smoothstep(0.34, 0.8, threads) * (1.0 - smoothstep(1.0, 1.12, v)));
        thin = mix(thin, skyAt(normalize(vec3(tilt.x * 0.5, 0.42 + tilt.y * 0.5, 1.0))), clamp(0.16 + 0.42 * tilt.y, 0.03, 0.55));
        float cover = 0.4 + 0.18 * soft(vec2(u * 2.0, 0.7)), open = lace(g, vec2(px, px * 2.0), cover), beside = lace(g + vec2(0.004, -0.007), vec2(px, px * 2.0), cover);
        thin *= 1.0 - 0.28 * beside * (1.0 - open);
        thin = mix(thin, lin(uFoam) * (0.72 + 0.34 * texture(uNoise, g * 3.0).a + 0.35 * clamp(open - beside, -0.3, 0.5)), open * 0.92);
        col = mix(col, thin, sheet);
      }
      // the edge: a rim of foam, thick here and thread-thin there
      float rim = (shore - v) / (0.012 + 0.03 * soft(vec2(u * 3.0, 0.5 + run * 2.0)));
      vec4 froth = texture(uNoise, vec2(u * 2.2, v * 3.0 - run * 0.4)), crumbs = texture(uNoise, vec2(u * 5.3, v * 7.0 - run * 0.9) + 0.2);
      float open = (1.0 - smoothstep(0.35, 0.95, rim + (froth.r - 0.46) * 1.4 + (0.5 - crumbs.g) * 0.9));
      col = mix(col, lin(uFoam) * (0.62 + 0.26 * crumbs.g + 0.3 * froth.a) * mix(0.86, 1.06, smoothstep(0.0, 0.5, rim)), open * 0.96);
      col = mix(beach, col, inWater);
    } else {
      col = beach;
    }
    // the far sea melts into the haze; fog brings that closer
    float z = 1.0 / max(v, 0.004);
    float mist = 0.55 * (1.0 - smoothstep(0.0, 0.022, v)) + uFall.z * (1.0 - exp(-z * 0.45)) * (1.0 - smoothstep(0.95, 1.15, v));
    col = mix(col, lin(uHaze), clamp(mist, 0.0, 0.96));
  }

  // bright light rolls off softly instead of being cut
  col = mix(col, 1.0 - 0.28 * exp(-(col - 0.72) / 0.28), step(0.72, col));
  col = sqrt(max(col, 0.0));

  // rain and snow in front, gone by the footer's text
  float air = 1.0 - smoothstep(uFoot - 60.0, uFoot, y);
  vec2 p = vec2(gl_FragCoord.x / uPx - uSize.x * 0.5, -y) / 380.0;
  if (uFall.x > 0.0) col += uFoam * (rain(p, 16.0, 4.5, 3.0) * 0.24 + rain(p, 30.0, 6.0, 11.0) * 0.14) * min(1.0, uFall.x * 2.5) * air;
  if (uFall.y > 0.0) col = mix(col, uFoam, min(1.0, snow(p, 5.0, 0.55, 2.0) + snow(p, 9.0, 0.75, 5.0) * 0.8 + snow(p, 16.0, 0.95, 9.0) * 0.55) * 0.85 * min(1.0, uFall.y * 2.5) * air);

  col += (hash12(gl_FragCoord.xy) - 0.5) / 255.0;
  outColor = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}`;
