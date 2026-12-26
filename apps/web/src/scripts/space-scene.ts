/**
 * The home page's sky, and the way from there up into space (scripts/takeoff.ts). At rest the camera stands by the sea
 * and looks up into a sky that matches the visitor's own: the Sun as high as it is there now, the same weather, and at
 * night the Moon in today's phase. When a search starts it climbs through the air and the clouds, over the
 * Mediterranean, until the whole Earth is in the picture. Drawn live with WebGL2 (space-shader.ts; the light of the
 * air: atmosphere.ts), so it stays sharp at every screen size and pixel density.
 *
 * Keeping it fast:
 * - it draws on every frame while the camera moves, and otherwise about 30 times a second for the drifting clouds and,
 *   up in space, the Earth's slow spin, in step with the sea (pace.ts); never while off screen or in a background tab;
 * - at rest only the part of the sky that can be seen above the sea is drawn;
 * - the drawing size follows the screen (pixel density capped at 2, about 8.3 million pixels at
 *   most) and steps down by itself if a device cannot keep up;
 * - the clouds are the most work: while the camera rests, sharp pictures of them are made a strip per frame and
 *   carried along by the wind, so no frame takes longer than the others;
 * - airliners and birds (sky-life.ts) load last, and pass in front of a kept copy of the sky, of which half is drawn again
 *   per frame, so that they move evenly on every frame of the screen;
 * - the sky needs no pictures by day, and three small ones (about 110 KB) by night. The maps of the Earth, for the
 *   way up, follow when the page has been idle: a light 2K set first (about 0.5 MB), then, once the visitor starts to fill
 *   in the form, sharper ones if the screen can show the difference and the device has the memory.
 *
 * Maps (public/space/v2/, made by tools/make-space-assets.py, which names their sources): the Earth by day, its night
 * lights and clouds, the Milky Way and the real stars in front of it, and, only for a night sky, the Moon.
 */
import { COPY, DETAIL, FRAGMENT, PUFFS, PUFF_ROOM, SKY_VERTEX, STARS, VERTEX } from './space-shader';
import { createAtmosphere } from './atmosphere';
import { beat, clockChip, middle, pace } from './pace';
import { programs } from './programs';
import { airOf, type Air, type Sky } from './sky';
import { add, cross, dot, norm, scale, smooth, type V3 } from './vec';
import type { LifeFrame, SkyLife } from './sky-life';

type V4 = [number, number, number, number];
export type Keys = Array<[t: number, value: number]>;

const DEG = Math.PI / 180;
const ASSETS = '/space/v2/';
/** Focal length: 22° across the shorter side, a long lens that flattens the close-up. */
const F = 1 / Math.tan(11 * DEG);
const MAX_DPR = 2;
const MAX_PIXELS = 3840 * 2160;
/** Seen from space the Earth keeps turning, west to east: degrees per second (a turn in 4 minutes). The way up always
 *  starts over the same sea. */
const SPIN_RATE = 1.5;
const spinShare = (t: number) => 1 - smooth(0.47, 0.66, t);
/** How fast the low clouds drift in a 4 m/s breeze, in Earth radii per second (they also slowly change shape). */
const WIND: [number, number] = [0.8e-5, 0.3e-5];
/** Height of the low clouds' undersides, in Earth radii: about 2.5 km. */
const CLOUD_ALT = 0.0004;
/** Up to about 40 km they are drawn as volumes; from further out the map shows the clouds. */
const PUFFS_FROM = 0.0066;
/** The clouds as volumes: pixels of their sharp pictures at most, how long one is drawn at and then fades in (seconds),
 *  and pixels while the camera is moving and every frame needs a new one. */
const PUFF_PIXELS = { mouse: 2_400_000, touch: 900_000 }, PUFF_TIME = { mouse: 0.55, touch: 0.9 }, QUICK_PIXELS = { mouse: 420_000, touch: 220_000 };
/** Milliseconds the graphics chip may take for a picture before it gets sharper, or coarser: it must leave room in every
 *  frame of the screen for the sea, the glass and what flies past. */
const FAST = 5, SLOW = 12;

// ---------- the way, as keyframes: 1 = the shore, looking up into the sky; 0.47 = in space, the whole Earth in view ----------
// (0.25, still further out, is only there for the bend of the curves)
// Camera height above the ground, as log10 of Earth radii: about 16 m up at the shore, then up through the clouds
// (about 2.5 km up) into space.
// x: Earth's centre across the screen, as a share of half the screen width; top: the highest point
// of the Earth (the horizon, once close), as a share of half the screen height. At the shore the
// horizon is below the bottom of the screen: the camera looks up into the sky.
// One set for wide screens and one for tall ones, blended in between.
const WIDE = {
  x: [[0.25, 0.36], [0.47, 0.2], [0.62, 0.04], [0.74, 0], [1, 0]] as Keys,
  top: [[0.25, 0.08], [0.47, 0.35], [0.62, 0.12], [0.74, -0.2], [0.84, -0.35], [0.92, -0.7], [1, -1.15]] as Keys,
  height: [[0.25, 0.653], [0.47, 0.204], [0.62, -1.1], [0.74, -2.52], [0.84, -3.15], [0.92, -3.7], [1, -5.6]] as Keys,
};
const TALL = {
  x: [[0.25, 0.06], [0.47, 0], [1, 0]] as Keys,
  top: [[0.25, 0.02], [0.47, 0.15], [0.62, 0.05], [0.74, -0.25], [0.84, -0.4], [0.92, -0.7], [1, -1.1]] as Keys,
  height: [[0.25, 0.618], [0.47, 0.25], [0.62, -1.1], [0.74, -2.52], [0.84, -3.15], [0.92, -3.7], [1, -5.6]] as Keys,
};
/** As far up as the camera goes. */
export const SPACE = 0.47;
// The point under the camera moves from the Ionian Sea, between Italy and Greece, to Africa and Arabia.
const LON: Keys = [[0.25, 34], [0.47, 40], [0.62, 23.5], [0.74, 18.6]];
const LAT: Keys = [[0.25, -2], [0.47, 13], [0.62, 25.5], [0.74, 34.8]];
/** The clouds of the map, turned this far (a share of a full turn), so that the storms of the Atlantic lie over Europe. */
const CLOUDS_FROM = -0.213;
const ROLL: Keys = [[0, -8], [0.74, -18]];
// The Sun, in degrees from straight behind the Earth. At the shore it is ahead and to the left, out of the picture, as
// high as the Sun is where the visitor is now: the two tracks end 38° above the horizon (day) and 48° below it (night,
// rising on the way up), and any other height is a blend of them (see sunBlend). In space it lights the Earth from the left.
const SUN_ANGLE_DAY: Keys = [[0.34, 62], [0.45, 100], [0.6, 118], [0.74, 128]];
const SUN_ANGLE_NIGHT: Keys = [[0.34, 62], [0.45, 100], [0.58, 112], [0.7, 88], [0.8, 58], [0.9, 42]];
const SUN_AROUND: Keys = [[0.3, -70], [0.45, -90], [0.74, -60]];
/** Share of the night track that ends with the Sun this many degrees above the horizon. */
const sunBlend = (height: number) => (38 - Math.min(60, Math.max(-48, height))) / 86;
/** What can be seen of the sky from the page at rest (scripts/place.ts), as shares of the picture's height from its top:
 *  the sky, from and to; and the Moon: its middle (across, as a share of the width) and its radius. The Moon is
 *  placed for the picture (bigger than the real one, always up at night); its shape is the real phase of the day. */
export interface View { from: number; to: number; moon: { x: number; y: number; r: number } }
const VIEW: View = { from: 0.05, to: 0.5, moon: { x: 0.78, y: 0.2, r: 0.045 } };
/** How bright the picture is made, along the way; and, down in the air, by the Sun's height in degrees: like the eye, the
 *  picture gets used to the dusk, though not all the way. */
const EXPOSURE: Keys = [[0.3, 8], [0.45, 7], [0.62, 6], [0.72, 6.5], [0.86, 8.5], [1, 8.5]];
const DUSK: Keys = [[-18, 900], [-12, 900], [-8, 380], [-5, 66], [-2, 14], [0, 6], [4, 2.7], [10, 1.7], [20, 1.25], [35, 1]];

/** Smooth curve through keyframes (Hermite, with Catmull-Rom tangents; flat at both ends). */
export function track(keys: Keys, t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  const n = keys.length - 1;
  if (t >= keys[n][0]) return keys[n][1];
  let i = 0;
  while (t > keys[i + 1][0]) i++;
  const [t0, p0] = keys[i], [t1, p1] = keys[i + 1];
  const h = t1 - t0, s = (t - t0) / h;
  const slope = (j: number) => (j <= 0 || j >= n ? 0 : (keys[j + 1][1] - keys[j - 1][1]) / (keys[j + 1][0] - keys[j - 1][0]));
  const m0 = slope(i) * h, m1 = slope(i + 1) * h;
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
}

/** A body's surface point (longitude/latitude, degrees) in its own frame: y north, x at 0°, 90°E at -z. */
const surface = (lon: number, lat: number): V3 => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.sin(lat * DEG), -Math.cos(lat * DEG) * Math.sin(lon * DEG)];

/**
 * Rotation (view → body frame, column-major for GLSL) that turns the body so the point lon/lat
 * faces `toward` (a view-space direction from the body's centre), north up, rolled by `roll`.
 */
function facing(toward: V3, lon: number, lat: number, roll: number): Float32Array {
  const back = norm(toward);
  let right = norm(cross([0, 1, 0], back));
  let up = cross(back, right);
  const c = Math.cos(roll * DEG), s = Math.sin(roll * DEG);
  [right, up] = [add(scale(right, c), scale(up, s)), add(scale(up, c), scale(right, -s))];
  const n = surface(lon, lat);
  const east: V3 = [-Math.sin(lon * DEG), 0, -Math.cos(lon * DEG)];
  const north = norm(cross(n, east));
  const m = new Float32Array(9);
  for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) m[j * 3 + i] = east[i] * right[j] + north[i] * up[j] + n[i] * back[j];
  return m;
}

/** View → the stars' frame: turned to the side by a, and up by b (so that they stand still over the horizon). */
function starTurn(a: number, b: number): Float32Array {
  const c = Math.cos(a), s = Math.sin(a), d = Math.cos(b), e = Math.sin(b);
  return new Float32Array([c, 0, -s, -s * e, d, -c * e, s * d, e, c * d]);
}

interface Frame {
  /** away from the Earth's centre; the camera's height above the ground, in Earth radii */
  up: V3; height: number;
  earthRot: Float32Array; cloudShift: number;
  /** the Sun: its direction, the cosine of its angle from straight up, how much of its disc the Earth does not hide */
  sun: V3; sunUp: number; sunVis: number;
  starRot: Float32Array; gain: number; nightAir: number; moonAt: V3;
}

/**
 * How the Moon stands: its lit edge leans down towards the Sun, more so near the equator, and south of
 * it the whole Moon is upside down. So a young Moon is lit on the right in London, on the left in Sydney.
 */
function moonOf(m: Sky['moon'] = { angle: 180, lit: 1, lat: 51.5 }): { lit: number; turn: V4 } {
  const e = m.angle * DEG, lean = Math.min(75, Math.max(15, (90 - Math.abs(m.lat)) * 0.6)) * Math.sin(e);
  const turn = (m.lat < 0 ? 180 + lean : -lean) * DEG;
  return { lit: m.lit, turn: [Math.cos(turn), Math.sin(turn), Math.sin(e), -Math.cos(e)] };
}

/** Everything the shader needs for the camera at t along the way, its nose up by `pitch` (a share of half the screen
 *  height), on a screen of aspect ratio w/h. */
function frameAt(t: number, pitch: number, aspect: number, spin = 0, night = 0, rest = VIEW): Frame {
  const halfW = Math.max(aspect, 1), halfH = Math.max(1 / aspect, 1);
  const wide = smooth(0.8, 1.25, aspect);
  const mix = (a: Keys, b: Keys) => track(b, t) + (track(a, t) - track(b, t)) * wide;
  const x = mix(WIDE.x, TALL.x) * halfW, top = (mix(WIDE.top, TALL.top) - pitch) * halfH;
  const height = 10 ** mix(WIDE.height, TALL.height);

  // Earth's centre lies its apparent radius below the line of sight to its top (the horizon)
  const alpha = Math.asin(1 / (1 + height)); // Earth's apparent radius, radians
  const across = Math.atan(x / F);
  const elevation = Math.atan(top / F) - alpha;
  const dirC: V3 = [Math.sin(across) * Math.cos(elevation), Math.sin(elevation), -Math.cos(across) * Math.cos(elevation)];
  const up = scale(dirC, -1);
  const earthRot = facing(up, track(LON, t) - spin * spinShare(t), track(LAT, t), track(ROLL, t));

  // the Sun, around the line from the camera through the Earth's centre
  const phi = (track(SUN_ANGLE_DAY, t) + (track(SUN_ANGLE_NIGHT, t) - track(SUN_ANGLE_DAY, t)) * night) * DEG;
  const rightT = norm(cross(dirC, [0, 1, 0]));
  const upT = cross(rightT, dirC);
  const beta = track(SUN_AROUND, t) * DEG;
  const side = add(scale(upT, Math.cos(beta)), scale(rightT, Math.sin(beta)));
  const sun = norm(add(scale(dirC, Math.cos(phi)), scale(side, Math.sin(phi))));

  // how much of the Sun's disc shows past the Earth (with its atmosphere)
  const R_SUN = 0.0095;
  const sunVis = smooth(alpha * 1.004 - R_SUN, alpha * 1.004 + R_SUN, phi);
  const sunUp = Math.min(1, Math.max(-1, dot(sun, up))), sunHeight = Math.asin(sunUp) / DEG;

  // the Moon stands still in the sky: it moves in the picture as the camera tilts; the stars do the same
  const end = (k: Keys) => k[k.length - 1][1], topAtRest = (end(TALL.top) + (end(WIDE.top) - end(TALL.top)) * wide) * halfH;
  const moonAt: V3 = [(2 * rest.moon.x - 1) * halfW, (1 - 2 * rest.moon.y) * halfH + top - topAtRest, 2 * rest.moon.r * halfH];
  const tilt = Math.min(0.25, Math.atan(top / F) - Math.atan(topAtRest / F)) * smooth(0.5, 0.74, t);

  const deep = 1 - smooth(0.002, 0.02, height);
  return {
    moonAt, up, height, earthRot, cloudShift: CLOUDS_FROM - 0.012 * t - spin * 0.00004, sun, sunUp, sunVis,
    starRot: starTurn(t * 14 * DEG, tilt), gain: track(EXPOSURE, t) * track(DUSK, sunHeight) ** (deep * (1 - 0.45 * smooth(0.0006, 0.003, height))), nightAir: deep * smooth(5, 13, -sunHeight),
  };
}

// ---------- shooting stars ----------
/** A shooting star: where it starts (shares of the sky that can be seen), its slope, its length, and how long it lasts, in seconds. */
interface Meteor { x: number; y: number; down: number; to: number; run: number; lasts: number; age: number }
/** For testing: ?meteor=0..1 holds one that far along its way. */
const HOLD_METEOR = typeof location === 'undefined' ? null : /[?&]meteor=(0?\.\d+)/.exec(location.search);

function newMeteor(): Meteor {
  const to = Math.random() < 0.5 ? -1 : 1, lasts = 0.7 + 0.7 * Math.random();
  // it crosses the middle of the screen's width rather than leaving it
  return { x: to > 0 ? 0.08 + 0.45 * Math.random() : 0.47 + 0.45 * Math.random(), y: 0.05 + 0.45 * Math.random(), down: 0.25 + 0.4 * Math.random(), to, run: 0.5 + 0.45 * Math.random(), lasts, age: HOLD_METEOR ? Number(HOLD_METEOR[1]) * lasts : 0 };
}

/** The streak on screen now: its head, the end of its tail, and its brightness. */
function meteorAt(m: Meteor, aspect: number, rest: View): { line: V4; glow: number } {
  const halfW = Math.max(aspect, 1), halfH = Math.max(1 / aspect, 1), t = m.age / m.lasts;
  const long = Math.hypot(1, m.down), x0 = (2 * m.x - 1) * halfW, y0 = (1 - 2 * (rest.from + (rest.to - rest.from) * m.y)) * halfH;
  const at = (s: number): [number, number] => [x0 + (m.to * m.run * s) / long, y0 - (m.down * m.run * s) / long];
  return { line: [...at(t), ...at(Math.max(0, t - 0.42))] as V4, glow: smooth(0, 0.12, t) * (1 - smooth(0.6, 1, t)) };
}

// ---------- textures ----------
type MapName = 'day' | 'night' | 'clouds' | 'milky' | 'moon';
/** Sizes available for the maps of the Earth, in thousands of pixels across (see tools/make-space-assets.py). */
const SIZES = { day: [2, 4, 8], night: [2, 4], clouds: [2, 4] };
const FILE: Record<MapName, string> = { day: 'earth-day', night: 'earth-night', clouds: 'earth-clouds', milky: 'milky-way', moon: 'moon' };

/** The texture of the stars, a star (or none) to a texel: place in its cell, brightness, colour. First the countless ones too
 *  faint for the eye, which make a dark sky look deep, in cells half as big; above them, in rows of their own, the real ones
 *  (stars.bin: place, brightness and colour in four bytes each, the brightest first). */
const STAR_ROWS = { faint: 2 * STARS.down, all: 3 * STARS.down }, STAR_WIDE = 2 * STARS.across;
function starCells(list: Uint8Array): Uint8Array {
  const cells = new Uint8Array(STAR_WIDE * STAR_ROWS.all * 4);
  let seed = 5;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let at = 0; at < STAR_WIDE * STAR_ROWS.faint * 4; at += 4) if (random() < 0.6) cells.set([40 + random() * 175, 40 + random() * 175, 40 + 215 * random() ** 3, random() * 200], at);
  for (let i = 0; i + 3 < list.length; i += 4) {
    const x = ((list[i] << 4) | (list[i + 1] >> 4)) / 4096 * STARS.across, y = (((list[i + 1] & 15) << 8) | list[i + 2]) / 4096 * STARS.down;
    const at = ((STAR_ROWS.faint + Math.floor(y)) * STAR_WIDE + Math.floor(x)) * 4, bright = list[i + 3] >> 4, edge = 0.07 + 0.015 * bright;
    // (moved a little if its glow would reach past its cell)
    const within = (v: number) => Math.min(1 - edge, Math.max(edge, v % 1)) * 255;
    if (!cells[at + 2]) cells.set([within(x), within(y), bright * 17, (list[i + 3] & 15) * 17], at);
  }
  return cells;
}

export interface SpaceOptions {
  sky: Sky;
  view: View;
  /** one picture instead of a moving sky (reduced motion): it has no way up either */
  still?: boolean;
  /** leave the maps of the Earth where they are (Data Saver): then it has no way up */
  light?: boolean;
}

export interface SpaceScene {
  /** Whether the Earth is there, so that the camera can climb. */
  canClimb(): boolean;
  /** Puts the camera at t along the way (1 the shore … SPACE), its nose up by `pitch` (a share of half the screen height). */
  climb(t: number, pitch: number): void;
  setVisible(visible: boolean): void;
  /** What can be seen of the sky from the page at rest, and where the Moon stands in it. */
  setView(view: View): void;
  /** Which part of the picture's height is free for planes and birds (shares, from its top). */
  setRoom(top: number, bottom: number): void;
  /** Whether the sea covers what lies below the view, so that nothing need be drawn there. */
  setCovered(covered: boolean): void;
  /** The Sun's height, the Moon and the weather; changes over a couple of seconds. */
  setSky(sky: Sky): void;
  /** Sharper maps of the Earth, if this screen can show them. */
  sharpen(): void;
}

/** The scene, once its first picture is on the canvas; null where that is not possible. */
export async function createSpaceScene(canvas: HTMLCanvasElement, opts: SpaceOptions): Promise<SpaceScene | null> {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const progs = programs(gl, 'space scene');
  const prog = progs.add(SKY_VERTEX, FRAGMENT), puffs = progs.add(VERTEX, PUFFS), copy = progs.add(VERTEX, COPY), detail = progs.add(VERTEX, DETAIL);
  const air3d = createAtmosphere(gl, (fragment) => progs.add(VERTEX, fragment));
  if (!(await progs.ready())) return null;
  gl.useProgram(copy);
  gl.uniform1i(gl.getUniformLocation(copy, 'uSky'), 9);
  gl.useProgram(prog);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const u = (name: string) => gl.getUniformLocation(prog, name);
  const U = {
    res: u('uRes'), halfMin: u('uHalfMin'), f: u('uF'), up: u('uUp'), away: u('uAway'), earthRot: u('uEarthRot'), cloudShift: u('uCloudShift'), wind: u('uWind'),
    sun: u('uSun'), sunFlat: u('uSunFlat'), sunOver: u('uSunOver'), sunUp: u('uSunUp'), sunVis: u('uSunVis'), gain: u('uGain'),
    starRot: u('uStarRot'), nightAir: u('uNightAir'), veil: u('uVeil'), mapSize: u('uMapSize'),
    air: u('uAir'), low: u('uLow'), time: u('uTime'), flash: u('uFlash'), slant: u('uSlant'), moon: u('uMoon'), moonTurn: u('uMoonTurn'), meteor: u('uMeteor'), meteorGlow: u('uMeteorGlow'),
    puffMix: u('uPuffMix'), puffDrift: u('uPuffDrift'), puffAmount: u('uPuffAmount'), high: u('uHigh'),
  };
  // which texture is where (5 to 8 and 3: sky-life.ts too; 11 to 13: atmosphere.ts)
  const units: Record<MapName, number> = { day: 0, night: 1, clouds: 2, milky: 15, moon: 17 };
  for (const [name, unit] of Object.entries({ uDay: 0, uNight: 1, uClouds: 2, uPuffs: 4, uPuffsNext: 10, uThrough: 11, uDome: 13, uDetail: 14, uMilky: 15, uStars: 16, uMoonMap: 17 })) gl.uniform1i(u(name), unit);
  gl.uniform1f(U.f, F);
  // the clouds as volumes: a tile of random values to make them of, and the pictures they are drawn into
  const P = Object.fromEntries(['uGrain', 'uRes', 'uHalfMin', 'uF', 'uHigh', 'uHazy', 'uQuick', 'uCover', 'uPassed', 'uChurn', 'uGrit', 'uUp', 'uLight', 'uWind'].map((n) => [n, gl.getUniformLocation(puffs, n)]));
  gl.useProgram(puffs);
  gl.uniform1i(P.uGrain, 3);
  gl.uniform1f(P.uF, F);
  gl.useProgram(prog);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, grain());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  /** A picture of the clouds: its size, and how the wind, the cover and the light were for it. */
  interface Puffs { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number; wind: number; cover: number; passed: [cover: number, reach: number]; light: V3; grit: number }
  const newPuffs = (): Puffs => {
    const tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
    gl.activeTexture(gl.TEXTURE10);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w: 1, h: 1, wind: 0, cover: 0, passed: [0, 1], light: [0, 1, 0], grit: 0 };
  };
  const quick = newPuffs(), fine = [newPuffs(), newPuffs(), newPuffs()], pointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  // on screen: the first turning into the second (0..1); being drawn: the next one, up to this row
  let puffsA = quick, puffsB = quick, puffFade = 1, coming: Puffs | null = null, puffRow = 0, puffTime = 0, puffStale = true;

  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = aniso ? Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 0;
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  const loaded: Partial<Record<MapName, number>> = {};
  const upload = (name: MapName, img: ImageBitmap, k: number) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + units[name]);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const colour = name === 'day' || name === 'milky';
    if (colour) gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, img);
    img.close();
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, maxAniso);
    loaded[name] = k;
    if (name === 'clouds') { gl.useProgram(prog); gl.uniform2f(U.mapSize, 1024 * k, 512 * k); }
  };
  const get = async (file: string) => {
    const res = await fetch(ASSETS + file);
    if (!res.ok) throw new Error(`${res.status}`);
    return res;
  };
  const fetchMap = async (name: MapName, k: number) => createImageBitmap(await (await get(`${FILE[name]}${k ? `-${k}k` : ''}.webp`)).blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  /** What the shaders make for themselves, once: the look-ups for the air, and a tile of finer structure than the maps have. */
  const prepare = () => {
    air3d.start();
    gl.activeTexture(gl.TEXTURE14);
    const tile = gl.createTexture(), fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tile);
    gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, 512, 512);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(4, maxAniso));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tile, 0);
    gl.viewport(0, 0, 512, 512);
    gl.useProgram(detail);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(prog);
  };
  const putStars = (list: Uint8Array) => {
    gl.activeTexture(gl.TEXTURE16);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, STAR_WIDE, STAR_ROWS.all, 0, gl.RGBA, gl.UNSIGNED_BYTE, starCells(list));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  };
  // nothing yet of what comes later
  gl.uniform2f(U.mapSize, 2048, 1024);
  for (const unit of Object.values(units)) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  // ---------- drawing ----------
  let shown = 1, pitch = 0, moved = false, movedAt = -1e9; // where the camera is along the way; whether that is new, and since when
  let visible = true, ready = false, raf = 0, last = 0, lastDraw = 0;
  /** by the sea, where the page is at rest */
  const ashore = () => shown === 1 && pitch === 0;
  let spin = 0;                          // degrees the Earth has turned since the scene started
  let breeze = 0;                        // how far the low clouds have drifted: seconds, times the wind
  let clock = 0;                         // seconds of rain or snow
  let night = sunBlend(opts.sky.height), nightTarget = night; // 0 the Sun 38° up, 1 deep night
  let air = airOf(opts.sky.weather), airTarget = air;
  let moon = moonOf(opts.sky.moon);
  let meteor: Meteor | null = null, nextMeteor = 3 + 4 * Math.random();
  let flash = 0, nextFlash = 4;          // lightning: brightness now, seconds to the next
  let density = 1;                       // pixels drawn per CSS pixel
  let quality = 1, restQuality = 0;      // steps down if frames take too long; what it was before the camera moved
  let most = 1, settling = false, beats = 0, tooSlow = false; // the quality that was not too much; timing the graphics chip; pictures since the start
  const slow: number[] = [], glide: number[] = [], chip: number[] = [];
  let aspect = 1, view = opts.view, room = { top: 0, bottom: 0.5 }, half = 0;
  let covered = false;                   // the sea lies over what is below the view
  let life: SkyLife | null = null;       // airliners and birds, once loaded
  let kept = { w: 0, h: 0, fbo: null as WebGLFramebuffer | null, tex: null as WebGLTexture | null, full: false }; // the sky without them
  let smoothLife = true, late = 0;       // off if the device cannot draw them more often than the sky; how many flights that happened in

  const size = () => {
    const r = canvas.getBoundingClientRect();
    let dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    const px = r.width * r.height * dpr * dpr;
    if (px > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / px);
    dpr *= quality;
    density = dpr;
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const a = r.width / Math.max(1, r.height);
    if (Math.abs(a / aspect - 1) > 0.002) puffStale = true;
    aspect = a;
  };

  /** A picture of the clouds made as big as it needs to be. */
  const fitPuffs = (p: Puffs, pixels: number) => {
    const k = Math.min(1, Math.sqrt(pixels / (canvas.width * canvas.height))) * Number(PUFF_ROOM);
    const w = Math.max(1, Math.round(canvas.width * k)), h = Math.max(1, Math.round(canvas.height * k));
    if (p.w === w && p.h === h) return;
    gl.activeTexture(gl.TEXTURE10);
    gl.bindTexture(gl.TEXTURE_2D, p.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    p.w = w; p.h = h;
  };
  /** The share of the picture's height, from its foot, that the sea covers: never drawn. */
  const hidden = () => (covered && ashore() ? Math.max(0, 1 - view.to) : 0);
  /** Rows of a picture of the clouds, as they are when the wind has carried them to `p.wind`. */
  const drawPuffs = (p: Puffs, fr: Frame, from = 0, rows = p.h) => {
    const high = fr.height / CLOUD_ALT;
    gl.useProgram(puffs);
    gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo);
    gl.viewport(0, 0, p.w, p.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, from, p.w, rows);
    gl.uniform2f(P.uRes, p.w, p.h);
    gl.uniform1f(P.uHalfMin, Math.min(p.w, p.h) / 2 / Number(PUFF_ROOM));
    gl.uniform1f(P.uHigh, high);
    gl.uniform1f(P.uHazy, 0.012 + 0.043 * Math.exp(-Math.max(0, high - 1) / 2.5));
    gl.uniform1f(P.uQuick, p === quick ? 1 : 0);
    gl.uniform1f(P.uCover, p.cover);
    gl.uniform2fv(P.uPassed, p.passed);
    gl.uniform1f(P.uChurn, (p.wind * 0.004) % 256);
    gl.uniform1f(P.uGrit, p.grit);
    gl.uniform3fv(P.uUp, fr.up);
    gl.uniform3fv(P.uLight, p.light);
    gl.uniform2f(P.uWind, (WIND[0] / CLOUD_ALT) * p.wind, (WIND[1] / CLOUD_ALT) * p.wind);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  /** How the clouds are lit and how many there are, now. At night the light is the Moon's. */
  const setPuffs = (p: Puffs, fr: Frame, wind: number) => {
    p.grit = (p.grit + 0.618) % 1; p.wind = wind; p.light = night > 0.57 ? moonDirection(fr) : fr.sun;
    // There are always some clouds to fly through. Those that are not the visitor's own do not appear out of nothing: at first
    // they are overhead, just out of the picture, where the nose finds them as it goes up; then they come out of the haze, the
    // far ones last. (From higher up one sees far, past the weather close by.)
    const near = Math.max(air.clouds, pace.aloft ? 0.42 : 0), nearby = 1 - smooth(1.5, 6, fr.height / CLOUD_ALT);
    const halfH = Math.max(1 / aspect, 1), overhead = 0.85 / Math.tan(Math.atan(halfH / F) + Math.atan((1.12 * halfH) / F));
    p.cover = 0.45 + (near - 0.45) * nearby;
    p.passed = [(near - air.clouds) * nearby, overhead * (300 / overhead) ** smooth(0.6, 2.9, pace.aloft)];
  };
  /**
   * The clouds close by. On the way up they change with every frame and are drawn small. While the camera rests, only
   * the wind moves them: sharp pictures of them are drawn a strip at a time, always the same small share of the work, and
   * turn into one another while the picture (space-shader.ts) lets them drift.
   */
  const clouds = (fr: Frame) => {
    const amount = 1 - smooth(PUFFS_FROM * 0.65, PUFFS_FROM, fr.height);
    gl.uniform1f(U.puffAmount, amount);
    if (!amount) return;
    const now = performance.now(), dt = Math.min(0.1, Math.max(0, now - puffTime) / 1000), first = puffStale && opts.still;
    puffTime = now;
    // (rows of it that nobody sees, less some for the wind)
    const out = hidden(), from = out > 0.1 ? 0.5 + (out - 0.5) / Number(PUFF_ROOM) - 0.04 : 0;
    if (!ashore() || puffStale) {
      const p = first ? fine[0] : quick;
      // (among the clouds, where they take the most work and are blurred by being close, smaller still)
      const high = fr.height / CLOUD_ALT, among = smooth(0.5, 0.9, high) * (1 - smooth(1.8, 5, high));
      fitPuffs(p, (first ? PUFF_PIXELS[pointer] : QUICK_PIXELS[pointer] * (1 - 0.55 * among)) * quality);
      setPuffs(p, fr, breeze);
      drawPuffs(p, fr);
      coming = null;
      // as the camera leaves, the sharp ones turn into these within a moment
      if (!ashore() && ready) {
        if (puffsB !== p) { if (puffFade > 0.5) puffsA = puffsB; puffsB = p; puffFade = 0; }
        puffFade = Math.min(1, puffFade + dt / 0.35);
      } else { puffsA = puffsB = p; puffFade = 1; }
      puffStale = !ashore();
    } else if (!opts.still) {
      if (!coming) {
        coming = fine.find((p) => p !== puffsA && p !== puffsB)!;
        fitPuffs(coming, (PUFF_PIXELS[pointer] * quality) / (1 - from));
        setPuffs(coming, fr, breeze + 2 * PUFF_TIME[pointer] * air.wind); // for the moment it will be seen
        puffRow = Math.floor(coming.h * from);
      }
      const share = dt / PUFF_TIME[pointer];
      if (puffRow < coming.h) {
        const rows = Math.min(coming.h - puffRow, Math.ceil(coming.h * (1 - from) * share));
        if (rows > 0) drawPuffs(coming, fr, puffRow, rows);
        puffRow += rows;
      }
      puffFade = Math.min(1, puffFade + share);
      if (puffRow >= coming.h && puffFade >= 1) { puffsA = puffsB; puffsB = coming; coming = null; puffFade = 0; }
    }
    gl.useProgram(prog);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, puffsA.tex);
    gl.activeTexture(gl.TEXTURE10); gl.bindTexture(gl.TEXTURE_2D, puffsB.tex);
    gl.uniform1f(U.puffMix, puffFade);
    const a = (breeze - puffsA.wind) / CLOUD_ALT, b = (breeze - puffsB.wind) / CLOUD_ALT;
    gl.uniform4f(U.puffDrift, WIND[0] * a, WIND[1] * a, WIND[0] * b, WIND[1] * b);
  };

  const moonDirection = (fr: Frame): V3 => norm([fr.moonAt[0] / F, fr.moonAt[1] / F, -1]);
  /** What the planes and birds need to know about the picture they fly through. */
  const lifeFrame = (): LifeFrame => {
    const fr = frameAt(1, 0, aspect, 0, night, view);
    return { w: canvas.width, h: canvas.height, f: F, up: fr.up, sun: fr.sun, moon: moonDirection(fr), moonLit: moon.lit, night, air, view: room, dot: density, amount: smooth(0.98, 1, shown) * (1 - smooth(0, 0.2, pitch)), hold: !ashore() };
  };
  /** A texture as big as the canvas for the sky by itself (and, as its opacity, how much cloud there is). */
  const keepSky = (w: number, h: number) => {
    if (kept.w === w && kept.h === h) return;
    kept.fbo ??= gl.createFramebuffer(); kept.tex ??= gl.createTexture();
    gl.activeTexture(gl.TEXTURE9);
    gl.bindTexture(gl.TEXTURE_2D, kept.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, kept.tex, 0);
    kept = { ...kept, w, h, full: false };
  };
  /** The kept sky, and what flies in it, onto the screen. */
  const showLife = () => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, kept.w, kept.h);
    gl.useProgram(copy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    life!.draw(lifeFrame());
    gl.useProgram(prog);
    gl.bindVertexArray(vao);
  };

  /** The whole picture; or, with something flying past, only half of the sky behind it (0 the lower, 1 the upper), so that
   *  every frame of the screen takes the same time and what flies moves evenly. The sky itself moves too slowly to tell. */
  const draw = (half = -1) => {
    const w = canvas.width, h = canvas.height;
    const fr = frameAt(shown, pitch, aspect, spin, night, view), foot = Math.floor(h * hidden());
    air3d.update(fr.height, fr.sunUp, fr.gain);
    gl.useProgram(prog);
    clouds(fr);
    const flying = pace.flying = !!life?.flying && shown > 0.98;
    if (flying) { keepSky(w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fbo); }
    gl.viewport(0, 0, w, h);
    const part = flying && kept.full && half >= 0, mid = (foot + h) >> 1;
    if (part || foot) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, part && half ? mid : foot, w, part ? (half ? h - mid : mid - foot) : h - foot); }
    gl.uniform2f(U.res, w, h);
    gl.uniform1f(U.halfMin, Math.min(w, h) / 2);
    gl.uniform3fv(U.up, fr.up);
    gl.uniform4fv(U.away, air3d.away(fr.height));
    gl.uniform1f(U.high, fr.height / CLOUD_ALT);
    gl.uniformMatrix3fv(U.earthRot, false, fr.earthRot);
    gl.uniform1f(U.cloudShift, fr.cloudShift);
    gl.uniform2f(U.wind, WIND[0] * breeze, WIND[1] * breeze);
    const { sun, sunUp, earthRot: r } = fr;
    gl.uniform3fv(U.sun, sun);
    gl.uniform3fv(U.sunFlat, norm(add(sun, scale(fr.up, -sunUp))));
    gl.uniform3f(U.sunOver, r[0] * sun[0] + r[3] * sun[1] + r[6] * sun[2], r[1] * sun[0] + r[4] * sun[1] + r[7] * sun[2], r[2] * sun[0] + r[5] * sun[1] + r[8] * sun[2]);
    gl.uniform1f(U.sunUp, sunUp);
    gl.uniform1f(U.sunVis, fr.sunVis);
    gl.uniform1f(U.gain, fr.gain);
    gl.uniformMatrix3fv(U.starRot, false, fr.starRot);
    gl.uniform1f(U.nightAir, fr.nightAir);
    gl.uniform1f(U.veil, 1 - 0.5 * smooth(0.01, 0.12, fr.height));
    // the weather comes in as the camera nears the clouds; rain, snow and fog only below them
    const low = smooth(0.86, 0.97, shown);
    gl.uniform4f(U.air, 0.5 + (air.clouds - 0.5) * smooth(0.55, 0.7, shown), air.rain * low, air.snow * low, air.fog * low);
    gl.uniform1f(U.low, low);
    gl.uniform1f(U.time, clock % 3600);
    gl.uniform1f(U.flash, flash * low);
    gl.uniform1f(U.slant, 0.05 * air.wind);
    gl.uniform4f(U.moon, fr.moonAt[0], fr.moonAt[1], fr.moonAt[2], moon.lit);
    gl.uniform4fv(U.moonTurn, moon.turn);
    const m = meteor && meteorAt(meteor, aspect, view);
    gl.uniform1f(U.meteorGlow, m ? m.glow * low * smooth(0.6, 0.95, night) : 0);
    if (m) gl.uniform4fv(U.meteor, m.line);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    kept.full = flying;
    if (flying) showLife();
  };

  /** While the camera rests and nothing flies: as sharp as the graphics chip can draw with time to spare. */
  const settle = () => {
    if (!ashore() || pace.flying || settling) return;
    settling = true;
    clockChip(gl, (ms) => {
      settling = false;
      if (!ashore() || pace.flying) { chip.length = 0; return; }
      if (chip.push(ms) < 9) return;
      const m = middle(chip);
      chip.length = 0;
      tooSlow = m > 60 && quality <= 0.5;
      if (m > SLOW && quality > 0.5) { most = quality * 0.95; quality *= 0.8; }
      else if (m < FAST && quality < 1 && Math.min(1, quality * 1.2) <= most) quality = Math.min(1, quality * 1.2);
      else return;
      size(); draw();
    });
  };

  const tick = (now: number) => {
    raf = 0;
    if (!ready || !visible) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    const moving = moved;
    moved = false;
    if (moving) movedAt = now;
    // on the way every frame of the screen is a new picture, so each has fewer pixels; once the camera rests it is sharp again
    const way = now - movedAt < 250;
    if (way !== restQuality > 0) {
      if (way) { restQuality = quality; quality = Math.max(0.5, quality * 0.75); } else { quality = restQuality; restQuality = 0; }
      slow.length = chip.length = 0;
      puffStale = true;
      if (ashore()) spin = 0;
      size();
    }
    // watch how long frames take on the way; draw even fewer pixels if the device falls behind
    if (last && moving) {
      slow.push(now - last);
      if (slow.length >= 12) {
        if (middle(slow) > 24 && quality > 0.55) { quality *= 0.85; size(); }
        slow.length = 0;
      }
    }
    last = now;
    const rate = SPIN_RATE * spinShare(shown);
    spin += rate * dt;
    // down here the low clouds drift, up there the Earth turns
    const drift = smooth(0.55, 0.65, shown);
    breeze += drift * dt * air.wind;
    clock += drift * dt;
    // lightning: one soft flash every 7 to 16 seconds, fading out (never a rapid flicker)
    flash *= Math.exp(-dt / 0.3);
    if (air.storm > 0.5 && shown > 0.86 && (nextFlash -= dt) <= 0) { flash = 0.6 + 0.4 * Math.random(); nextFlash = 7 + 9 * Math.random(); }
    // shooting stars: one every 5 to 14 seconds, in the visitor's night sky (not while something flies past)
    if (meteor && !HOLD_METEOR && (meteor.age += dt) > meteor.lasts) meteor = null;
    if (!meteor && !life?.flying && shown > 0.9 && night > 0.8 && air.clouds < 0.85 && (HOLD_METEOR || (nextMeteor -= dt) <= 0)) { meteor = newMeteor(); nextMeteor = 5 + 9 * Math.random(); }
    if (life && shown > 0.9) life.step(dt, lifeFrame());
    // while something flies past, watch that the device keeps up (after a hiccup, the next flight gets another chance)
    if (!smoothLife && late < 3 && !life?.flying) smoothLife = true;
    const flying = !moving && !!life?.flying && shown > 0.9, gliding = smoothLife && flying && life!.fast;
    if (gliding && now - lastDraw < 100) {
      glide.push(now - lastDraw);
      if (glide.length >= 24) { if (middle(glide) > 26) { smoothLife = false; late++; } glide.length = 0; }
    } else glide.length = 0;
    const idling = rate > 0 || drift > 0;
    // the Sun's height or the weather changing: over a couple of seconds
    const fading = night !== nightTarget || air !== airTarget;
    if (air !== airTarget) {
      const k = 1 - Math.exp(-dt / 0.8), next = { ...air };
      let gap = 0;
      for (const n of Object.keys(next) as (keyof Air)[]) { const g = airTarget[n] - next[n]; next[n] += g * k; gap = Math.max(gap, Math.abs(g)); }
      air = gap < 0.004 ? airTarget : next;
    }
    if (night !== nightTarget) { const gap = nightTarget - night; night = Math.abs(gap) < 0.002 ? nightTarget : night + gap * (1 - Math.exp(-dt / 0.8)); }
    // only the slow spin or the clouds move: about 30 frames a second is plenty
    const struck = beat(now), busy = moving || fading || !!meteor || puffStale;
    // while something flies past: half of the sky at a time (whole only as lightning strikes, which would show the seam),
    // on every frame of the screen if it is close by and the device keeps up
    if (!busy && flying && kept.full) {
      if (struck || (gliding && now - lastDraw >= 12)) { draw(flash < 0.01 ? (half ^= 1) : -1); lastDraw = now; }
    } else if (busy || (idling && struck)) { draw(); lastDraw = now; if (!busy && ++beats % 7 === 0) settle(); }
    raf = requestAnimationFrame(tick);
  };
  const kick = () => { if (!raf && ready && visible && !opts.still) raf = requestAnimationFrame(tick); };
  const redraw = () => { if (ready && visible) draw(); };

  new ResizeObserver(() => { size(); redraw(); }).observe(canvas);
  size();

  // ---------- loading ----------
  /** The sharpest map worth loading: about one map pixel per screen pixel where the Earth is largest. */
  const wanted = (name: keyof typeof SIZES): number => {
    const sizes = SIZES[name].filter((k) => k * 1024 <= maxTex);
    const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
    if (conn?.effectiveType && /(^|-)2g|3g/.test(conn.effectiveType)) return sizes[0];
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
    const r = canvas.getBoundingClientRect();
    const halfMin = (Math.min(r.width, r.height) / 2) * Math.min(devicePixelRatio || 1, MAX_DPR);
    const earthPx = halfMin * 1.6;
    // circumference in screen pixels; the clouds and night lights are soft, so they need less
    const need = 2 * Math.PI * earthPx * (name === 'day' ? 1 : 0.6);
    let pick = sizes[0];
    for (const k of sizes) if (k * 1024 <= need * 1.6) pick = k;
    if (pick >= 8 && memory < 8) pick = 4;
    return pick;
  };

  /** `fn` once the browser has nothing better to do. */
  const idle = <T>(fn: () => T) => new Promise<T>((done, fail) => {
    const run = () => { try { done(fn()); } catch (e) { fail(e); } };
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 }); else setTimeout(run, 100);
  });
  const EARTH = ['clouds', 'day', 'night'] as const;
  /** The stars and the Milky Way; the Moon's map only for a night sky. */
  let starsIn: Promise<void> | null = null, moonIn: Promise<void> | null = null;
  const loadStars = () => (starsIn ??= Promise.all([get('stars.bin').then((r) => r.arrayBuffer()), fetchMap('milky', 0)]).then(([list, milky]) => { putStars(new Uint8Array(list)); upload('milky', milky, 1); redraw(); }, () => { starsIn = null; }));
  const loadMoon = () => (moonIn ??= fetchMap('moon', 0).then((img) => { upload('moon', img, 1); redraw(); }, () => { moonIn = null; }));
  const nightSky = () => (nightTarget > 0.4 ? Promise.all([loadStars(), loadMoon()]) : null);

  let climbs = false, sharper: Promise<void> | null = null;
  /** The maps of the Earth, one at a time and between other work, as sharp as `pick` says. */
  const loadEarth = async (pick: (n: keyof typeof SIZES) => number) => {
    const coming = EARTH.filter((n) => (loaded[n] ?? 0) < pick(n)).map((n) => [n, fetchMap(n, pick(n))] as const);
    for (const [, img] of coming) img.catch(() => { /* reported below */ });
    for (const [n, img] of coming) {
      const k = pick(n), map = await img;
      while (restQuality) await new Promise((r) => { setTimeout(r, 200); }); // never in the middle of a flight, which would stop for it
      await idle(() => upload(n, map, k));
    }
  };
  let wantSharp = false;
  const sharpen = () => { wantSharp = true; if (climbs) sharper ??= loadEarth(wanted).catch(() => { sharper = null; /* the lighter maps stay */ }); };
  const loadRest = async () => {
    if (opts.still) return;
    if (!opts.light) {
      await Promise.all([loadEarth((n) => SIZES[n][0]), loadStars()]);
      climbs = true;
      if (wantSharp) sharpen();
    }
    // last of all, what flies in the sky; without it the scene is complete as it is
    await idle(() => {});
    life = await import('./sky-life').then((m) => m.createSkyLife(gl));
  };

  prepare();
  putStars(new Uint8Array(0));
  await Promise.race([nightSky(), new Promise((r) => { setTimeout(r, nightTarget > 0.4 ? 1500 : 0); })]);
  if (gl.isContextLost()) return null;
  ready = true;
  draw();
  kick();
  idle(loadRest).catch((e) => { console.warn('space scene:', e); });

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ready = climbs = false; canvas.dispatchEvent(new CustomEvent('space-lost', { bubbles: true })); });

  return {
    canClimb: () => climbs && (!tooSlow || /[?&]takeoff=/.test(location.search)),
    climb(t, up) {
      if (t === shown && up === pitch) return;
      shown = Math.min(1, Math.max(SPACE, t)); pitch = up; moved = true;
      kick();
    },
    setVisible(v) { visible = v; last = 0; if (v) { redraw(); kick(); } },
    setRoom(top, bottom) { room = { top, bottom }; },
    setView(next) { view = next; redraw(); },
    setCovered(c) { if (covered !== c) { covered = c; redraw(); } },
    setSky(s) {
      nightTarget = sunBlend(s.height);
      if (ready) nightSky();
      moon = moonOf(s.moon);
      const a = airOf(s.weather);
      if (JSON.stringify(a) !== JSON.stringify(airTarget)) airTarget = a;
      if (opts.still) { night = nightTarget; air = airTarget; puffStale = true; redraw(); } else kick();
    },
    sharpen,
  };
}

/** 256 × 256 random values, twice: the second set is the first moved by (37, 239) (see noise() in PUFFS). */
function grain(): Uint8Array {
  let seed = 11;
  const one = Uint8Array.from({ length: 65536 }, () => { seed = (seed * 16807) % 2147483647; return (seed >> 8) & 255; });
  const both = new Uint8Array(131072);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    both[(y * 256 + x) * 2] = one[y * 256 + x];
    both[(y * 256 + x) * 2 + 1] = one[((y - 239) & 255) * 256 + ((x - 37) & 255)];
  }
  return both;
}
