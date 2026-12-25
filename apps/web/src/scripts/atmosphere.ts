/**
 * The Earth's air for the home page's space scene, worked out the way light really travels through it (after S. Hillaire,
 * "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", 2020): air scatters blue most, haze throws
 * light onwards, ozone takes some of the orange. The same few numbers give the thin blue line round the Earth, the blue
 * sky and its pale horizon, the haze over far ground, and the colours of sunrise and dusk.
 *
 * It costs next to nothing, because the picture itself only looks things up in three small pictures made here:
 * - THROUGH, once: how much red, green and blue light gets through the air from a height in a direction;
 * - AGAIN, once: the light in the air that has been scattered more than once;
 * - DOME, only when the camera's height or the Sun's changes: the light of the air in every direction from the camera.
 *
 * All three hold square roots, so that they also fit 8 bits where a device cannot draw finer numbers.
 */

/** Size of DOME. Its lower half holds the directions towards the ground, its upper half the sky, with most rows at the horizon. */
const W = 192, H = 128;

/** What the air is made of. Lengths: 1 is the Earth's radius. */
const MADE_OF = /* glsl */ `
const float TOP = 1.0236;               // top of the air: 100 km, all of it drawn half again as deep as it is, so that it shows from space
const vec3 AIR = vec3(24.6, 57.5, 140.3); // light scattered per Earth radius at sea level, by air
const float HAZE = 16.9;                // and by haze, which also swallows a little
const vec3 OZONE = vec3(2.756, 7.975, 0.360);
vec3 airAt(float h) { return AIR * exp(-h / 0.001887); }
float hazeAt(float h) { return HAZE * exp(-h / 0.000283); }
vec3 lostAt(float h) { return airAt(h) + hazeAt(h) * 1.11 + OZONE * max(0.0, 1.0 - abs(h - 0.0059) / 0.00354); }
`;

/** Look-ups in THROUGH. r: distance from the Earth's centre; mu: cosine of the angle from straight up. */
const LIGHT = /* glsl */ `
uniform highp sampler2D uThrough;
// how much light comes in from outside the air in this direction (which must not lead into the ground)
vec3 through(float r, float mu) {
  float whole = sqrt(TOP * TOP - 1.0), rho = sqrt(max(r * r - 1.0, 0.0));
  float d = max(0.0, sqrt(max(r * r * (mu * mu - 1.0) + TOP * TOP, 0.0)) - r * mu);
  vec3 s = textureLod(uThrough, (vec2((d - TOP + r) / (rho + whole - TOP + r), rho / whole) * vec2(255.0, 63.0) + 0.5) / vec2(256.0, 64.0), 0.0).rgb;
  return s * s;
}
// sunlight there: none once the Sun has gone behind the Earth
vec3 sunAt(float r, float mu) {
  float edge = -sqrt(max(1.0 - 1.0 / (r * r), 0.0));
  return through(min(r, TOP), max(mu, edge)) * smoothstep(edge - 0.005, edge + 0.004, mu);
}
`;

const HEAD = /* glsl */ `#version 300 es
precision highp float;
out vec4 outColor;
const float PI = 3.14159265359;
${MADE_OF}`;

const THROUGH = /* glsl */ `${HEAD}
void main() {
  vec2 x = (gl_FragCoord.xy - 0.5) / vec2(255.0, 63.0);
  float whole = sqrt(TOP * TOP - 1.0), rho = whole * x.y, r = sqrt(rho * rho + 1.0);
  float d = TOP - r + x.x * (rho + whole - TOP + r);
  float mu = d < 1e-6 ? 1.0 : clamp((whole * whole - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 lost = vec3(0.0);
  for (int i = 0; i < 40; i++) {
    float t = d * (float(i) + 0.5) / 40.0;
    lost += lostAt(max(sqrt(r * r + t * t + 2.0 * r * mu * t) - 1.0, 0.0));
  }
  outColor = vec4(sqrt(exp(-lost * d / 40.0)), 1.0);
}`;

const AGAIN = /* glsl */ `${HEAD}
${LIGHT}
void main() {
  vec2 x = (gl_FragCoord.xy - 0.5) / 31.0;
  float mu = x.x * 2.0 - 1.0, r = clamp(1.0 + x.y * (TOP - 1.0), 1.00001, TOP - 0.00001);
  vec3 sun = vec3(sqrt(max(1.0 - mu * mu, 0.0)), mu, 0.0), second = vec3(0.0), share = vec3(0.0);
  for (int i = 0; i < 48; i++) {
    // directions evenly over the ball
    float z = 1.0 - (2.0 * float(i) + 1.0) / 48.0, a = 2.39996323 * float(i), q = sqrt(1.0 - z * z);
    vec3 rd = vec3(cos(a) * q, z, sin(a) * q);
    float down = r * r * z * z - r * r + 1.0;
    bool ground = z < 0.0 && down > 0.0;
    float far = ground ? -r * z - sqrt(down) : sqrt(r * r * z * z - r * r + TOP * TOP) - r * z, dt = far / 20.0;
    vec3 left = vec3(1.0);
    for (int j = 0; j < 20; j++) {
      vec3 at = vec3(0.0, r, 0.0) + rd * (float(j) + 0.5) * dt;
      float rp = length(at), h = max(rp - 1.0, 0.0);
      vec3 throws = airAt(h) + hazeAt(h), lost = lostAt(h), kept = exp(-lost * dt), here = left * throws * (1.0 - kept) / lost;
      second += here * sunAt(rp, dot(at, sun) / rp) / (4.0 * PI);
      share += here;
      left *= kept;
    }
    if (ground) { vec3 at = vec3(0.0, r, 0.0) + rd * far; float up = dot(at, sun); second += left * sunAt(1.0, up) * max(up, 0.0) * 0.2 / PI; }
  }
  outColor = vec4(sqrt(second / 48.0 / (1.0 - share / 48.0)), 1.0);
}`;

const DOME = /* glsl */ `${HEAD}
${LIGHT}
uniform highp sampler2D uAgain;
uniform vec4 uAway;                     // the camera: its distance from the centre, that squared less 1, cosine of the angle from straight up to the horizon and to the top of the air
uniform float uSunUp, uGain;            // the Sun: cosine of its angle from straight up; how bright the picture is made
void main() {
  // the direction this pixel is for (see domeAt)
  float q = (gl_FragCoord.x - 0.5) / ${W - 1}.0, y = gl_FragCoord.y - 0.5, k = (y >= ${H / 2}.0 ? y - ${H / 2}.0 : ${H / 2 - 1}.0 - y) / ${H / 2 - 1}.0;
  bool ground = y < ${H / 2}.0;
  float r = uAway.x, mu = ground ? uAway.z - k * k * (uAway.z + 1.0) : uAway.z + k * k * (uAway.w - uAway.z);
  float s = sqrt(max(1.0 - mu * mu, 0.0)), c = 1.0 - 2.0 * q * q * q * q;
  vec3 rd = vec3(s * c, mu, s * sqrt(max(1.0 - c * c, 0.0))), sun = vec3(sqrt(max(1.0 - uSunUp * uSunUp, 0.0)), uSunUp, 0.0);
  outColor = vec4(0.0, 0.0, 0.0, 1.0);
  float rm = r * mu, high = rm * rm - uAway.y + TOP * TOP - 1.0, low = rm * rm - uAway.y;
  if (high <= 0.0) return;
  bool inside = r < TOP;
  float from = inside ? 0.0 : max(0.0, -rm - sqrt(high)), to = ground ? -rm - sqrt(max(low, 0.0)) : sqrt(high) - rm;
  float nu = dot(rd, sun);
  float byAir = 3.0 / (16.0 * PI) * (1.0 + nu * nu);
  // haze throws light mostly onwards: a glow round the Sun
  const float G = 0.78;
  float byHaze = 3.0 / (8.0 * PI) * (1.0 - G * G) * (1.0 + nu * nu) / ((2.0 + G * G) * pow(1.0 + G * G - 2.0 * G * nu, 1.5));
  vec3 light = vec3(0.0), left = vec3(1.0);
  for (int i = 0; i < 32; i++) {
    float a = float(i) / 32.0, b = float(i + 1) / 32.0;
    if (inside) { a *= a; b *= b; }     // the air is thickest close to the camera
    float dt = (to - from) * (b - a);
    vec3 at = vec3(0.0, r, 0.0) + rd * (from + (to - from) * 0.5 * (a + b));
    float rp = length(at), h = max(rp - 1.0, 0.0), up = dot(at, sun) / rp;
    vec3 air = airAt(h), lost = lostAt(h), kept = exp(-lost * dt);
    float haze = hazeAt(h);
    vec3 again = textureLod(uAgain, (vec2(up * 0.5 + 0.5, h / (TOP - 1.0)) * 31.0 + 0.5) / 32.0, 0.0).rgb;
    light += left * (sunAt(rp, up) * (air * byAir + haze * byHaze) + (air + haze) * again * again) * (1.0 - kept) / lost;
    left *= kept;
  }
  outColor = vec4(sqrt(light * uGain), dot(left, vec3(1.0 / 3.0)));
}`;

/** For the shaders of the scene: the look-ups they need, and what must be set for them. */
export const ATMOSPHERE = /* glsl */ `
${MADE_OF}
${LIGHT}
uniform highp sampler2D uDome;
uniform vec4 uAway;       // the camera: its distance from the Earth's centre, that squared less 1, cosine of the angle from straight up to the horizon and to the top of the air
// the air in a direction: its own light, and how much of what lies behind gets through.
// mu: cosine of the angle from straight up; around: cosine of the angle, along the horizon, from the Sun
vec4 domeAt(float mu, float around) {
  bool ground = mu < uAway.z;
  float k = ground ? (uAway.z - mu) / (uAway.z + 1.0) : (mu - uAway.z) / (uAway.w - uAway.z);
  if (k > 1.0) return vec4(0.0, 0.0, 0.0, 1.0);
  vec2 at = vec2(sqrt(sqrt(max(0.5 - 0.5 * around, 0.0))) * ${W - 1}.0, ground ? ${H / 2 - 1}.0 - ${H / 2 - 1}.0 * sqrt(k) : ${H / 2}.0 + ${H / 2 - 1}.0 * sqrt(k));
  vec4 s = textureLod(uDome, (at + 0.5) / vec2(${W}.0, ${H}.0), 0.0);
  return vec4(s.rgb * s.rgb, s.a);
}
`;

export interface Atmosphere {
  /** The two pictures made once. */
  start(): void;
  /** The sky from this height (Earth radii above the ground), with the Sun this high (cosine of its angle from straight up). */
  update(height: number, sunUp: number, gain: number): void;
  /** For uAway in the shaders. */
  away(height: number): [number, number, number, number];
}

/** Texture units used: 11 THROUGH, 12 AGAIN, 13 DOME. `program` links a fragment shader to a triangle that fills the picture. */
export function createAtmosphere(gl: WebGL2RenderingContext, program: (fragment: string) => WebGLProgram): Atmosphere {
  const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const picture = (unit: number, w: number, h: number) => {
    const fbo = gl.createFramebuffer(), tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (const format of half ? [gl.RGBA16F, gl.RGBA8] : [gl.RGBA8]) {
      gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, gl.RGBA, format === gl.RGBA8 ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE) break;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, w, h };
  };
  const progs = { through: program(THROUGH), again: program(AGAIN), dome: program(DOME) };
  const pics = { through: picture(11, 256, 64), again: picture(12, 32, 32), dome: picture(13, W, H) };
  const paint = (name: keyof typeof progs, set?: (u: (n: string) => WebGLUniformLocation | null) => void) => {
    const p = progs[name], { fbo, w, h } = pics[name], u = (n: string) => gl.getUniformLocation(p, n);
    gl.useProgram(p);
    gl.uniform1i(u('uThrough'), 11);
    gl.uniform1i(u('uAgain'), 12);
    set?.(u);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  const away = (height: number): [number, number, number, number] => {
    const r = 1 + height, top = 1.0236;
    return [r, height * (2 + height), -Math.sqrt((height * (2 + height)) / (r * r)), r < top ? 1 : -Math.sqrt(1 - (top / r) ** 2)];
  };
  let last = [NaN, NaN, NaN];
  return {
    start() { paint('through'); paint('again'); },
    update(height, sunUp, gain) {
      if (Math.abs(height / last[0] - 1) < 1e-4 && Math.abs(sunUp - last[1]) < 1e-5 && Math.abs(gain / last[2] - 1) < 1e-4) return;
      last = [height, sunUp, gain];
      paint('dome', (u) => { gl.uniform4fv(u('uAway'), away(height)); gl.uniform1f(u('uSunUp'), sunUp); gl.uniform1f(u('uGain'), gain); });
    },
    away,
  };
}
