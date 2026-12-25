/**
 * The sea on the home page (components/Coast.astro): its horizon lies behind the glass search box, the waves
 * roll in below it, and the dry sand is the footer's background. Same Sun, Moon and weather as the sky above
 * (scripts/sky.ts); how it is drawn is in coast-shader.ts.
 *
 * Keeping it fast: it starts after the page has loaded, draws about 30 times a second and only while on
 * screen in a visible tab. It starts at a modest number of pixels, measures how long the graphics chip
 * takes, and draws more pixels (up to the screen's own) if there is time to spare, or fewer if there is not.
 * Nothing is downloaded for it. With reduced motion, or on a device far too slow for it, it is a still
 * picture; without WebGL2 the plain colours in global.css stay.
 */
import { VERTEX, NOISE, RIPPLES, SEA, WAVES } from './coast-shader';
import { beat, clockChip, middle, pace } from './pace';
import { airOf, currentSky, type Sky } from './sky';

const FRAME = 33;                 // ms between two pictures (see beat() in pace.ts)
const START_PIXELS = 2_000_000;   // drawn at first
const MAX_PIXELS = 8_300_000;     // about a 4K screen
const MIN_PIXELS = 350_000;
const FAST = 8, SLOW = 15;        // ms the graphics chip may take (with the sky's picture before it) before this one gets sharper, or coarser
const HAZE = 150;                 // px over which the sky picture turns into haze
const MIN_SEA = 40, MAX_SEA = 640; // px between the search box and the footer
const BEACH = 104;                // px of beach between the shoreline and the footer
const BEHIND = 0.42;              // the horizon lies behind the search box, this share of its height from the top
const BREAKERS = 0.12;            // breakers coming in per second
const NOISE_SIZE = { mouse: 2048, touch: 1024 }, RIPPLE_SIZE = { mouse: 512, touch: 256 }; // px; a finger's screen is a smaller one

type RGB = [number, number, number];
const hex = (s: string): RGB => [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) / 255) as RGB;
const NAMES = ['haze', 'sky', 'deep', 'face', 'foam'] as const;
/** Colours for the Sun's height in degrees; heights in between are blends. */
const BY_SUN: Array<[height: number, ...colours: RGB[]]> = [
  [-12, ...['1b1d2d', '0e1b36', '050b16', '0c222d', '69748f'].map(hex)],
  [-8, ...['201a33', '14203f', '07101e', '112a38', '646c89'].map(hex)],
  [-5, ...['36223f', '2a2f57', '0c1a2c', '1c3b4a', '857f9c'].map(hex)],
  [-3, ...['623f52', '5f5a7a', '13283b', '2b4b59', 'ab909e'].map(hex)],
  [-1, ...['b26553', '8c7488', '1a3646', '3a6165', 'dcae9f'].map(hex)],
  [1, ...['d0955f', '868097', '1c3e4c', '42746f', 'f3cba6'].map(hex)],
  [3, ...['cfad7e', '7b88a0', '194153', '3c7f79', 'f8dfc1'].map(hex)],
  [6, ...['c3b9a0', '6d85ad', '134158', '338580', 'faecdb'].map(hex)],
  [12, ...['c0c8c9', '6b8bb8', '0e3e5a', '2b8987', 'fbf7f0'].map(hex)],
  [38, ...['b9c7db', '628aba', '0b3a58', '289092', 'fdfdfd'].map(hex)],
];
const GREY = ['abb3bf', '838a96', '233a47', '486b6d', 'e6eaee'].map(hex);
/** The sand follows the page's light or dark theme (it turns with it at sunrise and sunset), so the footer's text stays readable. */
const SAND = { light: hex('c9b190'), low: hex('cba681'), lightGrey: hex('b9ab97'), dusk: hex('41333a'), night: hex('1f1c29') };

const mix = (a: RGB, b: RGB, k: number) => a.map((x, i) => x + (b[i] - x) * k) as RGB;
const ramp = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/** Everything that follows the sky, as one list of numbers the picture can ease between. */
function lookOf(s: Sky): number[] {
  const air = airOf(s.weather), h = s.height;
  let i = 0;
  while (i < BY_SUN.length - 2 && h > BY_SUN[i + 1][0]) i++;
  const [ha, ...a] = BY_SUN[i], [hb, ...b] = BY_SUN[i + 1];
  const k = Math.min(1, Math.max(0, (h - ha) / (hb - ha)));
  const gloom = Math.max(ramp(0.65, 1, air.clouds), air.fog), day = ramp(-6, 6, h);
  const dim = 1 - 0.16 * Math.max(air.rain, air.storm);
  const colours = NAMES.map((n, c) => {
    const base = mix(mix(a[c], b[c], k), GREY[c], gloom * day * 0.92);
    return n === 'foam' ? base : mix([0, 0, 0], base, dim);
  });
  const sand = h > -0.833 ? mix(mix(SAND.low, SAND.light, ramp(0, 12, h)), SAND.lightGrey, gloom) : mix(SAND.dusk, SAND.night, ramp(-4, -10, h));
  const low = 1 - ramp(6, 20, h);
  // light on the water: the Sun by day, the Moon at night, as strong as the Moon is full
  const moonlit = 1 - ramp(-10, -5, h);
  const glint = mix(mix([1, 0.97, 0.88], [1, 0.62, 0.32], low), [0.72, 0.8, 1], moonlit);
  const shine = (ramp(-3, 1, h) * (0.3 + 0.35 * low) + moonlit * 0.34 * s.moon.lit) * (1 - gloom);
  const wave = Math.min(1.5, 0.72 + 0.28 * air.wind) + 0.1 * air.storm;
  const height = (Math.min(48, Math.max(4, h)) * (1 - moonlit) + 24 * moonlit) * Math.PI / 180; // of the Sun or the Moon
  return [...colours.flat(), ...sand, ...glint, shine, wave, air.rain, air.snow, air.fog, 0.05 * air.wind, moonlit, height];
}

/** The sea is only as tall as leaves the whole search box on the screen, between the header and the shore, at the
 *  end of the page; on screens too small for that it is a narrow strip. */
function fitSea(root: HTMLElement, card: Element | null | undefined, footer: Element): void {
  const header = document.querySelector<HTMLElement>('.site-header')?.offsetHeight ?? 64;
  // (the document's height, not the window's: that one changes as a phone's address bar comes and goes)
  const room = document.documentElement.clientHeight - header - 20 - (card?.getBoundingClientRect().height ?? 0) - footer.getBoundingClientRect().height;
  root.style.minHeight = `${Math.round(Math.min(MAX_SEA, Math.max(MIN_SEA, room)))}px`;
}

export function initCoast(root: HTMLElement): void {
  const canvas = root.querySelector<HTMLCanvasElement>('.coast-canvas');
  const footer = document.querySelector<HTMLElement>('.site-footer');
  const landing = document.querySelector<HTMLElement>('.journey-landing');
  const card = landing?.querySelector<HTMLElement>('.search-card');
  if (!canvas || !footer || !landing) return;
  const fit = () => fitSea(root, card, footer);
  fit();
  const sizes = new ResizeObserver(fit);
  for (const el of [card, footer]) if (el) sizes.observe(el);
  addEventListener('resize', fit, { passive: true });
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, premultipliedAlpha: true });
  if (!gl) return;
  const sea = program(gl, SEA), bake = program(gl, NOISE), ripples = program(gl, RIPPLES);
  if (!sea || !bake || !ripples) return;
  gl.bindVertexArray(gl.createVertexArray());
  gl.disable(gl.DITHER);
  const cache = new Map<string, WebGLUniformLocation | null>();
  const U = (n: string) => { if (!cache.has(n)) cache.set(n, gl.getUniformLocation(sea, n)); return cache.get(n)!; };

  // the two tiles, in half floats where the device can draw those
  const fine = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const tile = (size: number, unit: number, half: boolean) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texStorage2D(gl.TEXTURE_2D, Math.log2(size) + 1, half ? gl.RGBA16F : gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const bound = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture;
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bound, 0);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE ? fbo : null;
  };
  const make = (size: number, unit: number) => (fine && tile(size, unit, true)) || tile(size, unit, false);
  const pointer = matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse', noiseSize = NOISE_SIZE[pointer], rippleSize = RIPPLE_SIZE[pointer];
  const noiseFbo = make(noiseSize, 0), rippleFbo = make(rippleSize, 1);
  if (!noiseFbo || !rippleFbo) return;
  const paint = (prog: WebGLProgram, fbo: WebGLFramebuffer, unit: number, size: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, size, size);
    gl.uniform1f(gl.getUniformLocation(prog, 'uTileSize'), size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(gl.TEXTURE_2D);
  };
  gl.useProgram(bake);
  paint(bake, noiseFbo, 0, noiseSize);
  gl.useProgram(sea);
  gl.uniform1i(U('uNoise'), 0);
  gl.uniform1i(U('uRipples'), 1);
  const waveAt = gl.getUniformLocation(ripples, 'uWaves');
  const waves = makeWaves(), waveData = new Float32Array(WAVES * 4);

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const journey = document.querySelector<HTMLElement>('.journey');
  let target = lookOf(currentSky()), look = target;
  let pixels = START_PIXELS, limit = MAX_PIXELS, asleep = false, visible = true, lost = false, raf = 0, last = 0, time = 40;
  // for testing: ?tide=0..1 starts that far between two breakers
  let tide = 3 + Number(/[?&]tide=(0?\.\d+)/.exec(location.search)?.[1] ?? 0.62);
  let full = false;                // every pixel of the screen is drawn
  let geo = { w: 0, h: 0, horizon: 0, sea: 1, foot: 0 };
  const slow: number[] = [], busy: number[] = [];

  /** Place the picture: from the foot of the sky picture (at the end of its slide) to the end of the page. */
  const layout = () => {
    const at = (el: Element) => { const r = el.getBoundingClientRect(); return { top: r.top + scrollY, bottom: r.bottom + scrollY }; };
    const own = at(root), foot = at(footer), box = at(card ?? landing);
    const live = !!journey?.classList.contains('is-live');
    // behind the glass box, but never below the end of the sky picture
    const skyEnd = live ? at(journey!).bottom - (parseFloat(journey!.dataset.slide || '0') || 0) : Infinity;
    const level = Math.min(skyEnd, box.top + (box.bottom - box.top) * BEHIND);
    const top = level - HAZE, horizon = HAZE;
    const w = root.clientWidth, h = Math.round(foot.bottom - top);
    geo = { w, h, horizon, sea: Math.max(160, own.bottom - BEACH - top - horizon), foot: foot.top - top };
    canvas.style.top = `${(top - own.top).toFixed(1)}px`;
    canvas.style.height = `${h}px`;
    const px = Math.min(devicePixelRatio || 1, 2, Math.sqrt(pixels / (w * h)), 4096 / Math.max(w, h));
    full = px >= Math.min(devicePixelRatio || 1, 2) - 0.01;
    const cw = Math.max(1, Math.round(w * px)), ch = Math.max(1, Math.round(h * px));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  };

  const draw = () => {
    if (lost) return;
    waves.forEach((w, i) => waveData.set([w.x, w.z, w.steep, (w.phase + w.speed * time) % (2 * Math.PI)], i * 4));
    gl.useProgram(ripples);
    gl.uniform4fv(waveAt, waveData);
    paint(ripples, rippleFbo, 1, rippleSize);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(sea);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(U('uSize'), geo.w, geo.h);
    gl.uniform1f(U('uPx'), canvas.height / geo.h);
    gl.uniform1f(U('uFade'), HAZE - 6);
    gl.uniform1f(U('uHorizon'), geo.horizon);
    gl.uniform1f(U('uSea'), geo.sea);
    gl.uniform1f(U('uFoot'), geo.foot);
    gl.uniform1f(U('uTime'), time);
    gl.uniform1f(U('uTide'), tide);
    ['uHaze', 'uSky', 'uDeep', 'uFace', 'uFoam', 'uSand'].forEach((n, i) => gl.uniform3f(U(n), look[i * 3], look[i * 3 + 1], look[i * 3 + 2]));
    gl.uniform4f(U('uGlint'), look[18], look[19], look[20], look[21]);
    gl.uniform1f(U('uWave'), look[22]);
    gl.uniform3f(U('uFall'), look[23], look[24], look[25]);
    gl.uniform1f(U('uSlant'), look[26]);
    // ahead and to the left the Sun, to the right, under its picture in the sky, the Moon
    const side = (0.28 * geo.w * look[27] - Math.min(0.5 * geo.sea, 0.2 * geo.w) * (1 - look[27])) / geo.sea, up = Math.tan(look[28]);
    const far = Math.hypot(side, up, 1);
    gl.uniform3f(U('uLight'), side / far, up / far, 1 / far);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const tick = (now: number) => {
    raf = 0;
    if (!visible || lost || asleep || still.matches) return;
    raf = requestAnimationFrame(tick);
    if (!beat(now) && last) return; // in step with the sky
    const gap = last ? now - last : FRAME;
    const dt = Math.min(0.1, gap / 1000);
    last = now;
    slow.push(gap);
    // while something flies past in the sky, how fast this goes says nothing about the sea, and a change would be seen
    if (pace.flying) slow.length = busy.length = 0;
    if (slow.length >= 20) {
      const late = middle(slow) > 48;
      const chip = busy.length >= 4 ? middle(busy) : NaN;
      if (late || chip > SLOW) {
        limit = pixels * 0.9; // and do not come back up to where it was too much
        if (pixels > MIN_PIXELS) { pixels = Math.max(MIN_PIXELS, Math.min(pixels, geo.w * geo.h * 4) * 0.65); layout(); }
        else if (middle(slow) > 160) asleep = true;
      } else if (chip < FAST && !full && pixels * 1.4 <= limit) { pixels *= 1.4; layout(); }
      slow.length = busy.length = 0;
    }
    time += dt;
    tide = (tide + dt * BREAKERS) % 5020; // a whole number of rounds of the shader's 251 wave shapes
    if (look !== target) {
      const k = 1 - Math.exp(-dt / 0.6);
      const next = look.map((x, i) => x + (target[i] - x) * k);
      look = next.every((x, i) => Math.abs(x - target[i]) < 0.002) ? target : next;
    }
    draw();
    if (slow.length % 3 === 1) clockChip(gl, (ms) => { if (!pace.flying) busy.push(ms); });
  };
  const kick = () => { last = 0; slow.length = 0; if (!raf && visible && !lost && !asleep && !still.matches) raf = requestAnimationFrame(tick); };
  const refresh = () => { layout(); draw(); };

  refresh();
  document.documentElement.classList.add('coast-on');
  refresh(); // the class can change the footer's height
  const ro = new ResizeObserver(refresh);
  for (const el of [root, footer, landing, card]) if (el) ro.observe(el);
  journey?.addEventListener('journey-slide', refresh);
  addEventListener('gl:sky', () => {
    const next = lookOf(currentSky());
    if (next.every((x, i) => x === target[i])) return;
    target = next;
    if (still.matches || asleep) { look = target; draw(); }
  });
  still.addEventListener('change', kick);
  new IntersectionObserver((e) => { visible = e[e.length - 1].isIntersecting; if (visible) { draw(); kick(); } }).observe(canvas);
  canvas.addEventListener('webglcontextlost', () => { lost = true; document.documentElement.classList.remove('coast-on'); });
}

/** The small waves on the water: mostly towards the shore, long ones steeper, each at its true speed (deep water: √(g·k)). */
function makeWaves(): Array<{ x: number; z: number; steep: number; phase: number; speed: number }> {
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const out = [], used = new Set<string>();
  while (out.length < WAVES) {
    const k = 2 * Math.pow(14, out.length / WAVES) * (0.85 + 0.3 * random());
    const turn = (random() + random() + random() - 1.5) * 1.15; // from straight ahead
    const x = Math.round(k * Math.sin(turn)), z = Math.round(k * Math.cos(turn));
    if ((!x && !z) || used.has(`${x},${z}`)) { seed += 1; continue; }
    used.add(`${x},${z}`);
    out.push({ x, z, steep: 0.085 * Math.pow(Math.hypot(x, z) / 3, -0.28), phase: random() * 2 * Math.PI, speed: 1.15 * Math.sqrt(Math.hypot(x, z)) });
  }
  return out;
}

function program(gl: WebGL2RenderingContext, fragment: string): WebGLProgram | null {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('coast:', gl.getShaderInfoLog(s)); return null; }
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('coast:', gl.getProgramInfoLog(p)); return null; }
  return p;
}
