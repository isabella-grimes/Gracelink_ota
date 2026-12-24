/**
 * The home page's space scene: a close-up of the Earth as the visitor scrolls (driven by
 * scripts/journey.ts). The Sun rises over its edge, swings round to light Arabia, and the camera
 * dives down through the atmosphere and the clouds to the sea, looking up into a
 * sky that matches the visitor's own: the Sun as high as it is there now, the same weather, and at
 * night the Moon in today's phase. Drawn live with WebGL2 by one shader (space-shader.ts), so it stays sharp at every screen size and pixel density.
 *
 * Keeping it fast:
 * - it draws when the scroll position changes, easing towards it, and otherwise about 30 times a
 *   second for the Earth's slow spin and, low down, the drifting clouds, in step with the sea (pace.ts);
 *   never while off screen or in a background tab;
 * - the drawing size follows the screen (pixel density capped at 2, about 8.3 million pixels at
 *   most) and steps down by itself if a device cannot keep up;
 * - the clouds are the most work: once the camera is below them, sharp pictures of them are made a strip per frame and
 *   carried along by the wind, so no frame takes longer than the others;
 * - airliners and birds (sky-life.ts) load last, and pass in front of a kept copy of the sky, of which half is drawn again
 *   per frame, so that they move evenly on every frame of the screen;
 * - textures load after the page has finished loading: a light 2K set first (about 0.7 MB), then
 *   sharper maps only if the screen can show the difference and the device has the memory.
 *
 * Maps (public/space/v1/, made by tools/make-space-assets.py): Earth day, night lights and clouds
 * from Solar System Scope (CC BY 4.0, based on NASA data).
 */
import { VERTEX, FRAGMENT, PUFFS, PUFF_ROOM, COPY } from './space-shader';
import { beat, clockChip, middle, pace } from './pace';
import { airOf, type Air, type Sky } from './sky';
import { add, cross, norm, scale, smooth, type V3 } from './vec';
import type { LifeFrame, SkyLife } from './sky-life';

type V4 = [number, number, number, number];
type Keys = Array<[t: number, value: number]>;

const DEG = Math.PI / 180;
const ASSETS = '/space/v1/';
/** Focal length: 22° across the shorter side, a long lens that flattens the close-up. */
const F = 1 / Math.tan(11 * DEG);
const MAX_DPR = 2;
const MAX_PIXELS = 3840 * 2160;
/** The Earth keeps turning, west to east, even while nobody scrolls: degrees per second (a turn in 4 minutes).
 *  It slows to a stop as the camera comes down into the sky, so the ground below stays still. */
const SPIN_RATE = 1.5;
/** How fast the low clouds drift in a 4 m/s breeze, in Earth radii per second (they also slowly change shape). */
const WIND: [number, number] = [0.8e-5, 0.3e-5];
/** Height of the low clouds, in Earth radii (CLOUD_ALT in the shader). */
const CLOUD_ALT = 0.0004;
/** The clouds seen from below: pixels of their sharp pictures at most, how long one is drawn at and then fades in (seconds),
 *  and pixels while the camera is still on its way down and every frame needs a new one. */
const PUFF_PIXELS = { mouse: 2_400_000, touch: 900_000 }, PUFF_TIME = { mouse: 0.55, touch: 0.9 }, QUICK_PIXELS = { mouse: 420_000, touch: 220_000 };
/** Milliseconds the graphics chip may take for a picture before it gets sharper, or coarser: it must leave room in every
 *  frame of the screen for the sea, the glass and what flies past. */
const FAST = 5, SLOW = 12;

// ---------- the story, as keyframes over the scroll (0 = top, 1 = end of the last chapter) ----------
// Camera height above the ground, as log10 of Earth radii: from space, down through the clouds
// (about 2.5 km up) to the shore, about 16 m up.
// x: Earth's centre across the screen, as a share of half the screen width; top: the highest point
// of the Earth (the horizon, once close), as a share of half the screen height. At the end the
// horizon is below the bottom of the screen: the camera looks up into the night sky.
// One set for wide screens and one for tall ones, blended in between.
const WIDE = {
  x: [[0, 0.3], [0.25, 0.36], [0.47, 0.2], [0.62, 0.04], [0.74, 0], [1, 0]] as Keys,
  top: [[0, -0.15], [0.25, 0.08], [0.47, 0.35], [0.62, 0.12], [0.74, -0.2], [0.84, -0.35], [0.92, -0.7], [1, -1.15]] as Keys,
  height: [[0, 0.373], [0.25, 0.653], [0.47, 0.204], [0.62, -1.1], [0.74, -2.52], [0.84, -3.15], [0.92, -3.7], [1, -5.6]] as Keys,
};
const TALL = {
  x: [[0, 0.06], [0.25, 0.06], [0.47, 0], [1, 0]] as Keys,
  top: [[0, -0.185], [0.25, 0.02], [0.47, 0.15], [0.62, 0.05], [0.74, -0.25], [0.84, -0.4], [0.92, -0.7], [1, -1.1]] as Keys,
  height: [[0, 0.41], [0.25, 0.618], [0.47, 0.25], [0.62, -1.1], [0.74, -2.52], [0.84, -3.15], [0.92, -3.7], [1, -5.6]] as Keys,
};
// The point under the camera moves from the Mediterranean night to Riyadh.
const LON: Keys = [[0, 28], [0.25, 34], [0.47, 42], [0.74, 46.7]];
const LAT: Keys = [[0, -14], [0.25, -2], [0.47, 14], [0.74, 24.7]];
const ROLL: Keys = [[0, -8], [0.74, -18]];
// The Sun: first just behind the edge of the Earth (sunrise), measured in Earth's apparent radius,
// then swinging round to light the face of the Earth, measured in degrees from straight behind it.
// It ends ahead and to the left, out of the picture, as high as the Sun is where the visitor is now:
// the two tracks end 38° above the horizon (day) and 48° below it (night, setting during the dive),
// and any other height is a blend of them (see sunBlend).
const SUN_EDGE: Keys = [[0, 0.993], [0.1, 1.1], [0.23, 2.2]];
const SUN_ANGLE_DAY: Keys = [[0.21, 20], [0.34, 62], [0.45, 100], [0.6, 118], [0.74, 128]];
const SUN_ANGLE_NIGHT: Keys = [[0.21, 20], [0.34, 62], [0.45, 100], [0.58, 112], [0.7, 88], [0.8, 58], [0.9, 42]];
const SUN_AROUND: Keys = [[0, 0], [0.15, -10], [0.3, -70], [0.45, -90], [0.74, -60]];
/** Share of the night track that ends with the Sun this many degrees above the horizon. */
const sunBlend = (height: number) => (38 - Math.min(60, Math.max(-48, height))) / 86;
/** The Moon at the end of the dive: x as a share of half the screen; y from the top of the screen, as a share of its
 *  height, once the picture has slid up behind the search box; radius in units of half the screen's shorter side.
 *  Chosen for the picture (bigger than the real one, always up at night); its shape is the real phase of the day. */
const MOON = { wide: { x: 0.56, y: 0.2, r: 0.1 }, tall: { x: 0.5, y: 0.23, r: 0.15 } };
const EXPOSURE: Keys = [[0, 1.15], [0.27, 1], [1, 1]];

/** Smooth curve through keyframes (Hermite, with Catmull-Rom tangents; flat at both ends). */
function track(keys: Keys, t: number): number {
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

function rotY(a: number): Float32Array {
  const c = Math.cos(a), s = Math.sin(a);
  return new Float32Array([c, 0, -s, 0, 1, 0, s, 0, c]);
}

interface Frame {
  earth: V3; earthRot: Float32Array; cloudShift: number;
  sun: V3; sunVis: number; sunScreen: V3;
  starRot: Float32Array; exposure: number; moonAt: V3;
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

/** Everything the shader needs for scroll position t on a screen of aspect ratio w/h. */
function frameAt(t: number, aspect: number, spin = 0, night = 0, slide = 0): Frame {
  const halfW = Math.max(aspect, 1), halfH = Math.max(1 / aspect, 1);
  const wide = smooth(0.8, 1.25, aspect);
  const mix = (a: Keys, b: Keys) => track(b, t) + (track(a, t) - track(b, t)) * wide;
  const x = mix(WIDE.x, TALL.x) * halfW, top = mix(WIDE.top, TALL.top) * halfH;
  const height = 10 ** mix(WIDE.height, TALL.height);

  // Earth's centre lies its apparent radius below the line of sight to its top (the horizon)
  const alpha = Math.asin(1 / (1 + height)); // Earth's apparent radius, radians
  const across = Math.atan(x / F);
  const elevation = Math.atan(top / F) - alpha;
  const dirC: V3 = [Math.sin(across) * Math.cos(elevation), Math.sin(elevation), -Math.cos(across) * Math.cos(elevation)];
  const earth = scale(dirC, 1 + height);
  const toCam = scale(dirC, -1);
  const earthRot = facing(toCam, track(LON, t) - spin, track(LAT, t), track(ROLL, t));

  // the Sun, around the line from the camera through the Earth's centre
  const edge = track(SUN_EDGE, Math.min(t, 0.23)) * alpha;
  const angle = track(SUN_ANGLE_DAY, t) + (track(SUN_ANGLE_NIGHT, t) - track(SUN_ANGLE_DAY, t)) * night;
  const phi = edge + (angle * DEG - edge) * smooth(0.21, 0.34, t);
  const rightT = norm(cross(dirC, [0, 1, 0]));
  const upT = cross(rightT, dirC);
  const beta = track(SUN_AROUND, t) * DEG;
  const side = add(scale(upT, Math.cos(beta)), scale(rightT, Math.sin(beta)));
  const sun = norm(add(scale(dirC, Math.cos(phi)), scale(side, Math.sin(phi))));

  // how much of the Sun's disc shows past the Earth (with its atmosphere)
  const R_SUN = 0.0095;
  const sunVis = smooth(alpha * 1.004 - R_SUN, alpha * 1.004 + R_SUN, phi);
  // where the Sun is on screen, for the lens ghosts
  let sunScreen: V3 = [0, 0, 0];
  if (sun[2] < 0) {
    const px = (sun[0] / -sun[2]) * F, py = (sun[1] / -sun[2]) * F;
    const off = Math.max(Math.abs(px) - halfW, Math.abs(py) - halfH);
    sunScreen = [px, py, 1 - smooth(-0.1, 0.4, off)];
  }

  // the Moon stands still in the sky: it comes down into the picture as the camera tilts up
  const m = (k: 'x' | 'y' | 'r') => MOON.tall[k] + (MOON.wide[k] - MOON.tall[k]) * wide;
  const end = (k: Keys) => k[k.length - 1][1], topAtEnd = (end(TALL.top) + (end(WIDE.top) - end(TALL.top)) * wide) * halfH;
  const moonAt: V3 = [m('x') * halfW, (1 - 2 * (m('y') + slide)) * halfH + top - topAtEnd, m('r')];

  return {
    moonAt, earth, earthRot, cloudShift: -0.012 * t - spin * 0.00004, sun, sunVis, sunScreen,
    starRot: rotY(t * 14 * DEG), exposure: track(EXPOSURE, t),
  };
}

// ---------- shooting stars ----------
/** A shooting star: where it starts (shares of the visible sky), its slope, its length, and how long it lasts, in seconds. */
interface Meteor { x: number; y: number; down: number; to: number; run: number; lasts: number; age: number }
/** For testing: ?meteor=0..1 holds one that far along its way. */
const HOLD_METEOR = typeof location === 'undefined' ? null : /[?&]meteor=(0?\.\d+)/.exec(location.search);

function newMeteor(): Meteor {
  const to = Math.random() < 0.5 ? -1 : 1, lasts = 0.7 + 0.7 * Math.random();
  // it crosses the middle of the screen's width rather than leaving it
  return { x: to > 0 ? 0.08 + 0.45 * Math.random() : 0.47 + 0.45 * Math.random(), y: 0.12 + 0.16 * Math.random(), down: 0.25 + 0.4 * Math.random(), to, run: 0.5 + 0.45 * Math.random(), lasts, age: HOLD_METEOR ? Number(HOLD_METEOR[1]) * lasts : 0 };
}

/** The streak on screen now: its head, the end of its tail, and its brightness. */
function meteorAt(m: Meteor, aspect: number, slide: number): { line: V4; glow: number } {
  const halfW = Math.max(aspect, 1), halfH = Math.max(1 / aspect, 1), t = m.age / m.lasts;
  const long = Math.hypot(1, m.down), x0 = (2 * m.x - 1) * halfW, y0 = (1 - 2 * (m.y + slide)) * halfH;
  const at = (s: number): [number, number] => [x0 + (m.to * m.run * s) / long, y0 - (m.down * m.run * s) / long];
  return { line: [...at(t), ...at(Math.max(0, t - 0.42))] as V4, glow: smooth(0, 0.12, t) * (1 - smooth(0.6, 1, t)) };
}

// ---------- textures ----------
type MapName = 'day' | 'night' | 'clouds';
/** Sizes available for each map, in thousands of pixels across (see tools/make-space-assets.py). */
const SIZES: Record<MapName, number[]> = { day: [2, 4, 8], night: [2, 4], clouds: [2, 4] };
const FILE: Record<MapName, string> = { day: 'earth-day', night: 'earth-night', clouds: 'earth-clouds' };

export interface SpaceOptions {
  /** Called once, when the first frame is on the canvas. */
  onReady?: () => void;
  /** Load the sharpest maps the device can hold, whatever the screen (used to make the still images). */
  best?: boolean;
  /** The sky at the end of the dive (default: day, a few clouds). */
  sky?: Sky;
  /** How far the picture slides up at the end, as a share of its height (places the Moon clear of the header). */
  slide?: number;
  /** see setView */
  view?: { top: number; bottom: number };
}

export interface SpaceScene {
  /** Scroll position through the story, 0..1. The picture eases towards it. */
  setProgress(t: number, immediate?: boolean): void;
  setVisible(visible: boolean): void;
  /** How far the picture slides up at the end, as a share of its height. */
  setSlide(share: number): void;
  /** Which part of the picture's height can be seen now, above the search box (shares, from its top): planes and birds keep to it. */
  setView(top: number, bottom: number): void;
  /** The Sun's height, the Moon and the weather at the end of the dive; changes over a couple of seconds. */
  setSky(sky: Sky): void;
  /** Resolves when the sharpest maps chosen for this screen are in use. */
  sharp: Promise<void>;
}

export function createSpaceScene(canvas: HTMLCanvasElement, opts: SpaceOptions = {}): SpaceScene | null {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.best });
  if (!gl) return null;
  const prog = program(gl, FRAGMENT), puffs = program(gl, PUFFS), copy = program(gl, COPY);
  if (!prog || !puffs || !copy) return null;
  gl.useProgram(copy);
  gl.uniform1i(gl.getUniformLocation(copy, 'uSky'), 9);
  gl.useProgram(prog);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const u = (name: string) => gl.getUniformLocation(prog, name);
  const U = {
    res: u('uRes'), halfMin: u('uHalfMin'), f: u('uF'), earth: u('uEarth'), earthRot: u('uEarthRot'), cloudShift: u('uCloudShift'), wind: u('uWind'),
    sun: u('uSun'), sunVis: u('uSunVis'), sunScreen: u('uSunScreen'),
    starRot: u('uStarRot'), exposure: u('uExposure'),
    air: u('uAir'), low: u('uLow'), time: u('uTime'), flash: u('uFlash'), slant: u('uSlant'), moon: u('uMoon'), moonTurn: u('uMoonTurn'), meteor: u('uMeteor'), meteorGlow: u('uMeteorGlow'),
    puffMix: u('uPuffMix'), puffDrift: u('uPuffDrift'), puffBase: u('uPuffBase'),
  };
  const units: Record<MapName, number> = { day: 0, night: 1, clouds: 2 };
  gl.uniform1i(u('uDay'), 0); gl.uniform1i(u('uNight'), 1); gl.uniform1i(u('uClouds'), 2);
  gl.uniform1f(U.f, F);
  // the clouds from below: a tile of random values to make them of, and the pictures they are drawn into
  gl.uniform1i(u('uPuffs'), 4); gl.uniform1i(u('uPuffsNext'), 10);
  const P = Object.fromEntries(['uGrain', 'uRes', 'uHalfMin', 'uF', 'uBase', 'uCover', 'uChurn', 'uGrit', 'uUp', 'uLight', 'uWind'].map((n) => [n, gl.getUniformLocation(puffs, n)]));
  gl.useProgram(puffs);
  gl.uniform1i(P.uGrain, 3);
  gl.uniform1f(P.uF, F);
  gl.useProgram(prog);
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, 256, 256, 0, gl.RG, gl.UNSIGNED_BYTE, grain());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  /** A picture of the clouds: its size, and how the wind, the cover and the light were for it. */
  interface Puffs { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number; wind: number; cover: number; light: V3; grit: number }
  const newPuffs = (): Puffs => {
    const tex = gl.createTexture()!, fbo = gl.createFramebuffer()!;
    gl.activeTexture(gl.TEXTURE10);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w: 1, h: 1, wind: 0, cover: 0, light: [0, 1, 0], grit: 0 };
  };
  const quick = newPuffs(), fine = [newPuffs(), newPuffs(), newPuffs()], pointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
  // on screen: the first turning into the second (0..1); being drawn: the next one, up to this row
  let puffsA = quick, puffsB = quick, puffFade = 1, coming: Puffs | null = null, puffRow = 0, puffTime = 0, puffStale = true;
  /** Height of the clouds' undersides above the camera, 1 being their height above the ground. */
  const baseOf = (far: number) => Math.max(0.02, 1 - (far - 1) / CLOUD_ALT);

  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const maxAniso = aniso ? Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number) : 0;
  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;

  const loaded: Partial<Record<MapName, number>> = {};
  const upload = (name: MapName, img: ImageBitmap, k: number) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + units[name]);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const colour = name === 'day';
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
  };
  const fetchMap = async (name: MapName, k: number) => {
    const res = await fetch(`${ASSETS}${FILE[name]}-${k}k.webp`);
    if (!res.ok) throw new Error(`${res.status}`);
    return createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  };

  // ---------- drawing ----------
  let target = 0, shown = 0, visible = true, ready = false, raf = 0, last = 0, lastDraw = 0;
  let spin = 0;                          // degrees the Earth has turned since the scene started
  let breeze = 0;                        // how far the low clouds have drifted: seconds, times the wind
  let clock = 0;                         // seconds of rain or snow
  let night = sunBlend(opts.sky?.height ?? 38), nightTarget = night; // 0 the Sun 38° up, 1 deep night
  let air = airOf(opts.sky?.weather ?? null), airTarget = air;
  let moon = moonOf(opts.sky?.moon);
  let meteor: Meteor | null = null, nextMeteor = 3 + 4 * Math.random();
  let flash = 0, nextFlash = 4;          // lightning: brightness now, seconds to the next
  const spinning = !opts.best;           // the stills show the opening exactly
  let dot = 1;                           // pixels drawn per CSS pixel
  let quality = 1;                       // steps down if frames take too long
  let most = 1, settling = false, beats = 0; // the quality that was not too much; timing the graphics chip; pictures since the start
  const slow: number[] = [], glide: number[] = [], chip: number[] = [];
  let aspect = 1, slide = opts.slide ?? 0, view = opts.view ?? { top: 0, bottom: 0.5 }, half = 0;
  let life: SkyLife | null = null;       // airliners and birds, once loaded
  let kept = { w: 0, h: 0, fbo: null as WebGLFramebuffer | null, tex: null as WebGLTexture | null, full: false }; // the sky without them
  let smoothLife = true, late = 0;       // off if the device cannot draw them more often than the sky; how many flights that happened in

  const size = () => {
    const r = canvas.getBoundingClientRect();
    let dpr = Math.min(devicePixelRatio || 1, MAX_DPR);
    const px = r.width * r.height * dpr * dpr;
    if (px > MAX_PIXELS) dpr *= Math.sqrt(MAX_PIXELS / px);
    dpr *= quality;
    dot = dpr;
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
  /** Rows of a picture of the clouds, as they are when the wind has carried them to `p.wind`. */
  const drawPuffs = (p: Puffs, fr: Frame, from = 0, rows = p.h) => {
    const far = Math.hypot(...fr.earth);
    gl.useProgram(puffs);
    gl.bindFramebuffer(gl.FRAMEBUFFER, p.fbo);
    gl.viewport(0, 0, p.w, p.h);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, from, p.w, rows);
    gl.uniform2f(P.uRes, p.w, p.h);
    gl.uniform1f(P.uHalfMin, Math.min(p.w, p.h) / 2 / Number(PUFF_ROOM));
    gl.uniform1f(P.uBase, baseOf(far));
    gl.uniform1f(P.uCover, p.cover);
    gl.uniform1f(P.uChurn, (p.wind * 0.004) % 256);
    gl.uniform1f(P.uGrit, p.grit);
    gl.uniform3f(P.uUp, -fr.earth[0] / far, -fr.earth[1] / far, -fr.earth[2] / far);
    gl.uniform3fv(P.uLight, p.light);
    gl.uniform2f(P.uWind, (WIND[0] / CLOUD_ALT) * p.wind, (WIND[1] / CLOUD_ALT) * p.wind);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  };
  /** How the clouds are lit and how many there are, now. At night the light is the Moon's. */
  const setPuffs = (p: Puffs, fr: Frame, wind: number) => { p.grit = (p.grit + 0.618) % 1; p.wind = wind; p.cover = air.clouds; p.light = night > 0.57 ? moonDirection(fr) : fr.sun; };
  /**
   * The clouds from below. On the way down they change with every frame and are drawn small. Once there, only the wind
   * moves them: sharp pictures of them are drawn a strip at a time, always the same small share of the work, and
   * turn into one another while the picture (space-shader.ts) lets them drift.
   */
  const clouds = (fr: Frame) => {
    const far = Math.hypot(...fr.earth);
    if (far - 1 >= CLOUD_ALT) return;
    const now = performance.now(), dt = Math.min(0.1, Math.max(0, now - puffTime) / 1000), rest = shown === 1 && spinning;
    puffTime = now;
    if (!rest || puffStale) {
      const p = spinning ? quick : fine[0];
      fitPuffs(p, (spinning ? QUICK_PIXELS : PUFF_PIXELS)[pointer] * quality);
      setPuffs(p, fr, breeze);
      drawPuffs(p, fr);
      puffsA = puffsB = p; puffFade = 1; coming = null; puffStale = false;
    } else {
      if (!coming) {
        coming = fine.find((p) => p !== puffsA && p !== puffsB)!;
        fitPuffs(coming, PUFF_PIXELS[pointer] * quality);
        setPuffs(coming, fr, breeze + 2 * PUFF_TIME[pointer] * air.wind); // for the moment it will be seen
        puffRow = 0;
      }
      const share = dt / PUFF_TIME[pointer];
      if (puffRow < coming.h) {
        const rows = Math.min(coming.h - puffRow, Math.ceil(coming.h * share));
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
    gl.uniform1f(U.puffBase, baseOf(far));
  };

  const moonDirection = (fr: Frame): V3 => norm([fr.moonAt[0] / F, fr.moonAt[1] / F, -1]);
  /** What the planes and birds need to know about the picture they fly through. */
  const lifeFrame = (): LifeFrame => {
    const fr = frameAt(1, aspect, 0, night, slide);
    return { w: canvas.width, h: canvas.height, f: F, up: scale(norm(fr.earth), -1), sun: fr.sun, moon: moonDirection(fr), moonLit: moon.lit, night, air, view, dot, amount: smooth(0.9, 0.97, shown), hold: shown < 1 || shown !== target };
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
    const fr = frameAt(shown, aspect, spin, night, slide);
    clouds(fr);
    const flying = pace.flying = !!life?.flying && shown > 0.9;
    if (flying) { keepSky(w, h); gl.bindFramebuffer(gl.FRAMEBUFFER, kept.fbo); }
    gl.viewport(0, 0, w, h);
    const part = flying && kept.full && half >= 0;
    if (part) { gl.enable(gl.SCISSOR_TEST); gl.scissor(0, half ? h >> 1 : 0, w, half ? h - (h >> 1) : h >> 1); }
    gl.uniform2f(U.res, w, h);
    gl.uniform1f(U.halfMin, Math.min(w, h) / 2);
    gl.uniform3fv(U.earth, fr.earth);
    gl.uniformMatrix3fv(U.earthRot, false, fr.earthRot);
    gl.uniform1f(U.cloudShift, fr.cloudShift);
    gl.uniform2f(U.wind, WIND[0] * breeze, WIND[1] * breeze);
    gl.uniform3fv(U.sun, fr.sun);
    gl.uniform1f(U.sunVis, fr.sunVis);
    gl.uniform3fv(U.sunScreen, fr.sunScreen);
    gl.uniformMatrix3fv(U.starRot, false, fr.starRot);
    gl.uniform1f(U.exposure, fr.exposure);
    // the weather comes in as the camera nears the clouds; rain, snow and fog only below them
    const low = smooth(0.86, 0.97, shown);
    gl.uniform4f(U.air, 0.5 + (air.clouds - 0.5) * smooth(0.55, 0.7, shown), air.rain * low, air.snow * low, air.fog * low);
    gl.uniform1f(U.low, low);
    gl.uniform1f(U.time, clock % 3600);
    gl.uniform1f(U.flash, flash * low);
    gl.uniform1f(U.slant, 0.05 * air.wind);
    gl.uniform4f(U.moon, fr.moonAt[0], fr.moonAt[1], fr.moonAt[2], moon.lit);
    gl.uniform4fv(U.moonTurn, moon.turn);
    const m = meteor && meteorAt(meteor, aspect, slide);
    gl.uniform1f(U.meteorGlow, m ? m.glow * low * smooth(0.6, 0.95, night) : 0);
    if (m) gl.uniform4fv(U.meteor, m.line);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (part) gl.disable(gl.SCISSOR_TEST);
    kept.full = flying;
    if (flying) showLife();
  };

  /** Once the camera has arrived and nothing flies: as sharp as the graphics chip can draw with time to spare. */
  const settle = () => {
    if (shown !== 1 || pace.flying || settling) return;
    settling = true;
    clockChip(gl, (ms) => {
      settling = false;
      if (shown !== 1 || pace.flying) { chip.length = 0; return; }
      if (chip.push(ms) < 9) return;
      const m = middle(chip);
      chip.length = 0;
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
    const moving = shown !== target;
    // watch how long frames take while scrolling; draw fewer pixels if the device falls behind
    if (last && moving) {
      slow.push(now - last);
      if (slow.length >= 12) {
        if (middle(slow) > 24 && quality > 0.55) { quality *= 0.85; size(); }
        slow.length = 0;
      }
    }
    last = now;
    const rate = spinning ? SPIN_RATE * (1 - smooth(0.47, 0.7, shown)) : 0;
    spin += rate * dt;
    // the spin stops as the camera comes down; from then on the low clouds drift instead
    const drift = spinning ? smooth(0.55, 0.65, shown) : 0;
    breeze += drift * dt * air.wind;
    clock += drift * dt;
    // lightning: one soft flash every 7 to 16 seconds, fading out (never a rapid flicker)
    flash *= Math.exp(-dt / 0.3);
    if (air.storm > 0.5 && shown > 0.86 && (nextFlash -= dt) <= 0) { flash = 0.6 + 0.4 * Math.random(); nextFlash = 7 + 9 * Math.random(); }
    // shooting stars: one every 5 to 14 seconds, in the night sky at the end of the dive (not while something flies past)
    if (meteor && !HOLD_METEOR && (meteor.age += dt) > meteor.lasts) meteor = null;
    if (!meteor && !life?.flying && shown > 0.9 && night > 0.8 && air.clouds < 0.85 && (HOLD_METEOR || (nextMeteor -= dt) <= 0)) { meteor = newMeteor(); nextMeteor = 5 + 9 * Math.random(); }
    if (life && shown > 0.9 && spinning) life.step(dt, lifeFrame());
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
    if (moving) {
      const gap = target - shown;
      shown = Math.abs(gap) < 1e-4 ? target : shown + gap * (1 - Math.exp(-dt / 0.12));
    }
    // only the slow spin or the clouds move: about 30 frames a second is plenty
    const struck = beat(now), busy = moving || fading || !!meteor;
    // while something flies past: half of the sky at a time (whole only as lightning strikes, which would show the seam),
    // on every frame of the screen if it is close by and the device keeps up
    if (!busy && flying && kept.full) {
      if (struck || (gliding && now - lastDraw >= 12)) { draw(flash < 0.01 ? (half ^= 1) : -1); lastDraw = now; }
    } else if (busy || (idling && struck)) { draw(); lastDraw = now; if (!busy && ++beats % 7 === 0) settle(); }
    if (idling || fading || shown !== target) raf = requestAnimationFrame(tick);
    else last = 0;
  };
  const kick = () => { if (!raf && ready && visible) raf = requestAnimationFrame(tick); };

  new ResizeObserver(() => { size(); if (ready) draw(); }).observe(canvas);
  size();

  // ---------- loading ----------
  /** The sharpest map worth loading: about one map pixel per screen pixel where the Earth is largest. */
  const wanted = (name: MapName): number => {
    const sizes = SIZES[name].filter((k) => k * 1024 <= maxTex);
    if (opts.best) return sizes[sizes.length - 1];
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

  const idle = (fn: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 100));
  const first: MapName[] = ['day', 'night', 'clouds'];
  const sharp = (async () => {
    const base = await Promise.all(first.map((n) => fetchMap(n, opts.best ? wanted(n) : SIZES[n][0])));
    base.forEach((img, i) => upload(first[i], img, opts.best ? wanted(first[i]) : SIZES[first[i]][0]));
    ready = true;
    shown = target;
    draw();
    opts.onReady?.();
    kick(); // start the spin
    // then the sharper maps, one at a time, swapped in while the browser is idle
    for (const n of first) {
      const k = wanted(n);
      if ((loaded[n] ?? 0) >= k) continue;
      try {
        const img = await fetchMap(n, k);
        await new Promise<void>((done) => idle(() => { upload(n, img, k); if (visible) draw(); done(); }));
      } catch { /* keep the lighter map */ }
    }
    // last of all, what flies in the sky; without it the scene is complete as it is
    if (spinning) idle(() => {
      import('./sky-life').then((m) => m.createSkyLife(gl)).then((l) => { life = l; kick(); }, (e) => console.warn('space scene:', e));
    });
  })();
  sharp.catch(() => { /* no maps: the still image stays */ });

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ready = false; canvas.dispatchEvent(new CustomEvent('space-lost', { bubbles: true })); });

  return {
    setProgress(t, immediate) {
      target = Math.min(1, Math.max(0, t));
      if (immediate || !ready) { shown = target; if (ready) draw(); return; }
      kick();
    },
    setVisible(v) { visible = v; last = 0; if (v) { if (ready) draw(); kick(); } },
    setView(top, bottom) { view = { top, bottom }; },
    setSlide(share) { if (share !== slide) { slide = share; if (ready && visible) draw(); } },
    setSky(s) {
      nightTarget = sunBlend(s.height);
      moon = moonOf(s.moon);
      const a = airOf(s.weather);
      if (JSON.stringify(a) !== JSON.stringify(airTarget)) airTarget = a;
      kick();
    },
    sharp: sharp.then(() => undefined, () => undefined),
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

function program(gl: WebGL2RenderingContext, fragment: string): WebGLProgram | null {
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('space scene:', gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, VERTEX), fs = shader(gl.FRAGMENT_SHADER, fragment);
  if (!vs || !fs) return null;
  const p = gl.createProgram()!;
  gl.attachShader(p, vs); gl.attachShader(p, fs);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('space scene:', gl.getProgramInfoLog(p)); return null; }
  return p;
}
