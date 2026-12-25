/**
 * What flies in the home page's sky behind the search box, one at a time (sky-turns.ts): an airliner with GraceLink's logo
 * (white with the blue logo in the light theme, navy with the golden one in the dark theme), sometimes a high flight that
 * draws its vapour trail behind the clouds instead; and in between a flock of gulls. Each takes the light of the sky it flies
 * through: daylight, an orange evening, or at night the Moon, lit cabin windows and softly blinking lamps.
 *
 * Loaded by space-scene.ts after everything else. The shapes and the paint are worked out here (sky-life-models.ts); the
 * only pictures are those of the logo, which the page's header and footer use too. Each group is drawn, finer than the
 * screen and with smooth edges, into a small picture just big enough for it, and laid over the sky.
 *
 * World axes are right, up, back (towards the viewer), in metres, with the camera at 0; "units" are half the shorter side of the screen.
 */
import { airliner, gull, LIGHTS, paintLivery, STRIDE, type LogoArt, type Mesh } from './sky-life-models';
import {
  BIRD_FRAGMENT, BIRD_VERTEX, LAMP_FRAGMENT, LAMP_VERTEX, LAYER_FRAGMENT, LAYER_VERTEX, PLANE_FRAGMENT, PLANE_VERTEX, SHADOW_FRAGMENT, SHADOW_VERTEX, TRAIL_FRAGMENT, TRAIL_VERTEX,
} from './sky-life-shader';
import type { Air } from './sky';
import { takeTurns } from './sky-turns';
import { add, blend, cross, dot, norm, scale, smooth, type V3 } from './vec';

/** The picture they fly through. Directions are in view space (x right, y up, looking along -z). */
export interface LifeFrame {
  /** the canvas, in pixels, and its focal length in units */
  w: number; h: number; f: number;
  up: V3; sun: V3; moon: V3; moonLit: number;
  /** 0: the Sun 38° up, 0.44: on the horizon, 1: deep night (sunBlend in space-scene.ts) */
  night: number;
  air: Air;
  /** the part of the picture's height that can be seen above the search box now, as shares from its top; and pixels drawn per CSS pixel */
  view: { top: number; bottom: number }; dot: number;
  /** 0..1 as the camera arrives below the clouds */
  amount: number;
  /** still on the way there: nothing new sets off */
  hold: boolean;
}
export interface SkyLife {
  step(dt: number, f: LifeFrame): void;
  draw(f: LifeFrame): void;
  /** something is in the sky; and it is close enough to need more frames than the sky itself */
  readonly flying: boolean;
  readonly fast: boolean;
}

const rand = (a: number, b: number) => a + (b - a) * Math.random();
const TAU = Math.PI * 2, DEG = Math.PI / 180;
/** Seconds of empty sky after each airliner or flock, from and to. */
const PAUSE = [7, 16] as const;
/** For testing: ?fly=plane:0.5 (or high, or birds) holds it that far along its way; ?fly=plane:0.5,go lets it fly on from there. */
const HOLD = /[?&]fly=(plane|high|birds):(0?\.\d+)(,go)?/.exec(location.search);

/** A straight way across the picture, level with the ground or climbing. */
interface Way { from: V3; go: V3; length: number; speed: number; left: boolean }
/** Through the screen point (x 0, y in units) `far` metres away; `turn` is how far it heads away from the viewer, `climb` how steeply it rises (radians). */
function wayAcross(f: LifeFrame, y: number, far: number, turn: number, climb: number, speed: number, margin: number): Way {
  const world = worldOf(f), left = Math.random() < 0.5, side = left ? -1 : 1, halfW = Math.max(1, f.w / f.h);
  const go = add(scale(world.right, side * Math.cos(turn) * Math.cos(climb)), scale(world.back, -Math.sin(turn) * Math.cos(climb)), scale(world.up, Math.sin(climb)));
  const mid: V3 = [0, (y * far) / f.f, -far];
  // how far along the way the point at the edge of the screen (plus the margin) is
  const reach = (x: number) => (-x * mid[2] - mid[0] * f.f) / (go[0] * f.f + x * go[2]);
  const a = reach(-side * (halfW + margin)), b = reach(side * (halfW + margin));
  return { from: add(mid, scale(go, a)), go, length: b - a, speed, left };
}
const worldOf = (f: LifeFrame) => { const up = f.up, right = norm(add([1, 0, 0], scale(up, -up[0]))); return { up, right, back: cross(right, up) }; };
/** A share of the picture's height, from its top, as units. */
const unitsDown = (f: LifeFrame, share: number) => (1 - 2 * share) * Math.max(1, f.h / f.w);

interface Flight { high: boolean; way: Way; s: number; pitch: number; bank: number; after: number; seed: number }
interface Bird { behind: number; side: number; above: number; size: number; seed: number; rate: number }
interface Flock { way: Way; t: number; lasts: number; birds: Bird[]; wave: number; seed: number }

export async function createSkyLife(gl: WebGL2RenderingContext): Promise<SkyLife> {
  // made in small steps between other work, so that scrolling stays smooth meanwhile
  const rest = () => new Promise<void>((done) => { if ('requestIdleCallback' in window) requestIdleCallback(() => done(), { timeout: 250 }); else setTimeout(done, 30); });
  const touch = matchMedia('(pointer: coarse)').matches;

  // ---------- programs: compiled side by side by the browser, and only asked about once they are ready ----------
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const build = (vertex: string, fragment: string) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); }
    gl.linkProgram(p);
    return p;
  };
  const sources = { plane: [PLANE_VERTEX, PLANE_FRAGMENT], shadow: [SHADOW_VERTEX, SHADOW_FRAGMENT], bird: [BIRD_VERTEX, BIRD_FRAGMENT], layer: [LAYER_VERTEX, LAYER_FRAGMENT], trail: [TRAIL_VERTEX, TRAIL_FRAGMENT], lamp: [LAMP_VERTEX, LAMP_FRAGMENT] } as const;
  type Name = keyof typeof sources;
  const names = Object.keys(sources) as Name[], progs = {} as Record<Name, { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }>;
  for (const n of names) { progs[n] = { p: build(sources[n][0], sources[n][1]), u: {} }; if (!parallel) await rest(); }
  for (const n of names) {
    const { p, u } = progs[n];
    for (let i = 0; parallel && i < 200 && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR); i++) await new Promise((r) => setTimeout(r, 50));
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${n}: ${gl.getProgramInfoLog(p)} ${gl.getAttachedShaders(p)?.map((s) => gl.getShaderInfoLog(s)).join(' ')}`);
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number; i--;) { const name = gl.getActiveUniform(p, i)!.name; u[name] = gl.getUniformLocation(p, name); }
    await rest();
  }

  // ---------- shapes ----------
  const outer = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const vertices = (m: Mesh) => {
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, m.data, gl.STATIC_DRAW);
    [3, 3, 2, 2].reduce((at, n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, at); return at + n * 4; }, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.index, gl.STATIC_DRAW);
    return { vao, count: m.index.length };
  };
  const empty = gl.createVertexArray();
  await rest(); const plane = vertices(airliner()); gl.bindVertexArray(outer);
  await rest(); const bird = vertices(gull());
  const MOST = 24, PER = 11, flockData = new Float32Array(MOST * PER), flockBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, flockBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, flockData.byteLength, gl.DYNAMIC_DRAW);
  [4, 4, 3].reduce((at, n, i) => { gl.enableVertexAttribArray(4 + i); gl.vertexAttribPointer(4 + i, n, gl.FLOAT, false, PER * 4, at); gl.vertexAttribDivisor(4 + i, 1); return at + n * 4; }, 0);
  gl.bindVertexArray(outer);

  // ---------- paint, shadow, and the small picture with smooth edges ----------
  await rest();
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  for (const unit of [5, 6]) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number));
  }
  const wanted = () => document.documentElement.dataset.theme === 'dark';
  let painted: boolean | null = null, painting = false; // which livery is on: true the dark theme's
  const repaint = async () => {
    const dark = wanted(), tone = dark ? 'gold' : 'blue';
    painting = true;
    try {
      const load = async (name: string) => { const i = new Image(); i.src = `/brand/${name}.webp`; try { await i.decode(); return i; } catch { return null; } };
      const [word, land, craft] = await Promise.all([load(`wordmark-${tone}-tag`), load(dark ? 'earth-gold' : 'earth-white'), load(`plane-${tone}`)]);
      await rest();
      const livery = paintLivery(touch ? 1024 : 2048, dark, { word, land, plane: craft } satisfies LogoArt);
      for (const [unit, img, format] of [[5, livery.paint, gl.SRGB8_ALPHA8], [6, livery.glow, gl.RGBA8]] as const) {
        await rest();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, img);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    } finally { painted = dark; painting = false; }
  };
  await repaint();
  const SHADOW = 1024, LAYER = touch ? [1024, 640] : [1920, 1024], FINER = touch ? 1.5 : 2; // drawn this much finer than the screen, where it fits
  gl.activeTexture(gl.TEXTURE8);
  const shadowTex = gl.createTexture(), shadowFbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);
  gl.activeTexture(gl.TEXTURE7);
  const layerTex = gl.createTexture(), layerFbo = gl.createFramebuffer(), fineFbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, layerTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, LAYER[0], LAYER[1]);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  gl.bindFramebuffer(gl.FRAMEBUFFER, layerFbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, layerTex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fineFbo);
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
  for (const [at, format] of [[gl.COLOR_ATTACHMENT0, gl.RGBA8], [gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24]] as const) {
    const rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, LAYER[0], LAYER[1]);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, rb);
  }
  const whole = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (!whole) throw new Error('no smooth edges here');

  // ---------- light ----------
  interface Light { from: V3; color: V3; top: V3; low: V3; ground: V3; dark: number }
  const lightOf = (f: LifeFrame): Light => {
    const up = dot(f.up, f.sun), day = smooth(-0.05, 0.3, up), low = smooth(-0.16, -0.02, up) * (1 - smooth(0.08, 0.36, up)), night = 1 - smooth(-0.2, 0.05, up);
    const gloom = smooth(0.65, 1, f.air.clouds), back = worldOf(f).back;
    // the Sun stands ahead, out of the picture, and would only light the far side: it is moved a little towards the viewer
    const sun = norm(add(scale(f.sun, 0.55), scale(back, 0.55), scale(f.up, 0.2 * day))), moon = norm(add(scale(f.moon, 0.7), scale(back, 0.45), scale(f.up, 0.35)));
    const color = add(scale([1, 0.97, 0.92], 1.15 * day), scale([1.35, 0.68, 0.33], low), scale([0.6, 0.72, 1], 0.42 * (0.3 + 0.7 * f.moonLit) * night));
    const by = (d: V3, e: V3, n: V3, g: V3): V3 => blend(add(scale(blend(d, e, low), 1 - night), scale(n, night)), scale(g, Math.max(0.05, 1 - night)), gloom * 0.85);
    return {
      from: norm(blend(sun, moon, smooth(0.75, 1, night))), color: scale(color, 1 - 0.88 * gloom), dark: 1 - smooth(-0.12, 0.1, up),
      top: by([0.09, 0.18, 0.45], [0.17, 0.18, 0.3], [0.03, 0.045, 0.09], [0.2, 0.22, 0.26]), low: by([0.5, 0.6, 0.76], [0.62, 0.36, 0.17], [0.06, 0.068, 0.11], [0.4, 0.45, 0.52]),
      ground: by([0.05, 0.1, 0.16], [0.1, 0.08, 0.09], [0.02, 0.022, 0.032], [0.1, 0.12, 0.14]),
    };
  };
  const setLight = (u: Record<string, WebGLUniformLocation | null>, l: Light, f: LifeFrame) => {
    gl.uniform3fv(u.uSun, l.from); gl.uniform3fv(u.uSunCol, l.color); gl.uniform3fv(u.uUp, f.up);
    gl.uniform3fv(u.uSkyTop, l.top); gl.uniform3fv(u.uSkyLow, l.low); gl.uniform3fv(u.uGround, l.ground);
  };

  // ---------- drawing one group: into the small picture, then onto the sky ----------
  /** Where the group is on the screen, in units: only that part is drawn. */
  type Box = [x0: number, y0: number, x1: number, y1: number];
  const intoSky = (f: LifeFrame, box: Box, alpha: number, behind: number, near: number, far: number, prog: { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }, paint: () => void) => {
    const half = Math.min(f.w, f.h) / 2, px = (v: number, size: number) => Math.min(size, Math.max(0, v * half + size / 2));
    const x0 = Math.floor(px(box[0], f.w) - 2), y0 = Math.floor(px(box[1], f.h) - 2), x1 = Math.ceil(px(box[2], f.w) + 2), y1 = Math.ceil(px(box[3], f.h) + 2);
    const bw = x1 - x0, bh = y1 - y0;
    if (bw < 6 || bh < 6) return;
    // (in steps, so that it does not change with every frame as the group grows)
    const room = Math.min(FINER, LAYER[0] / bw, LAYER[1] / bh), k = room > 0.5 ? Math.floor(room * 4) / 4 : room, w = Math.max(1, Math.floor(bw * k)), h = Math.max(1, Math.floor(bh * k));
    gl.bindFramebuffer(gl.FRAMEBUFFER, fineFbo);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.SCISSOR_TEST); gl.scissor(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.useProgram(prog.p);
    gl.uniform1f(prog.u.uF, f.f);
    gl.uniform4f(prog.u.uBox, ((x0 + x1) / 2 - f.w / 2) / half, ((y0 + y1) / 2 - f.h / 2) / half, bw / 2 / half, bh / 2 / half);
    gl.uniform2f(prog.u.uRange, Math.max(1, near), far);
    paint();
    gl.disable(gl.DEPTH_TEST);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, layerFbo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // (no invalidateFramebuffer here: some graphics drivers then lose the picture just copied, which flickers)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, f.w, f.h);
    gl.scissor(x0, y0, bw, bh);
    const { p, u } = progs.layer;
    gl.useProgram(p);
    gl.bindVertexArray(empty);
    gl.uniform1i(u.uLayer, 7); gl.uniform1i(u.uSky, 9);
    gl.uniform4f(u.uPart, x0, y0, w / bw / LAYER[0], h / bh / LAYER[1]);
    gl.uniform1f(u.uAlpha, alpha); gl.uniform1f(u.uBehind, behind);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.BLEND); gl.disable(gl.SCISSOR_TEST);
  };
  const boxOf = (f: LifeFrame, points: V3[], room = 0): Box => {
    const b: Box = [9, 9, -9, -9];
    for (const p of points) { const w = Math.max(1, -p[2]), x = (p[0] * f.f) / w, y = (p[1] * f.f) / w; b[0] = Math.min(b[0], x - room); b[1] = Math.min(b[1], y - room); b[2] = Math.max(b[2], x + room); b[3] = Math.max(b[3], y + room); }
    return b;
  };

  // ---------- airliners ----------
  const CORNERS: V3[] = [-21, 21].flatMap((x) => [-4, 8.6].flatMap((y) => [-18.6, 18.6].map((z): V3 => [x, y, z])));
  let shadowFor: V3 = [0, 0, 0];
  const drawFlight = (f: LifeFrame, l: Light, t: Flight) => {
    const world = worldOf(f), at = add(t.way.from, scale(t.way.go, t.s)), clear = 1 - f.air.fog;
    const alpha = f.amount * clear * (1 - 0.25 * Math.max(f.air.rain, f.air.snow));
    if (alpha < 0.02) return;
    const pitch = Math.asin(t.way.go[0] * f.up[0] + t.way.go[1] * f.up[1] + t.way.go[2] * f.up[2]) + t.pitch;
    const level = norm(add(t.way.go, scale(world.up, -dot(t.way.go, world.up))));
    const ahead = add(scale(level, Math.cos(pitch)), scale(world.up, Math.sin(pitch)));
    // the air is never quite still
    const bank = t.bank + 0.012 * Math.sin(t.s * 0.02 + t.seed) + 0.008 * Math.sin(t.s * 0.051 + t.seed * 2);
    const r0 = norm(cross(ahead, world.up)), u0 = cross(r0, ahead), c = Math.cos(bank), s = Math.sin(bank);
    const up = add(scale(u0, c), scale(r0, s)), right = add(scale(r0, c), scale(u0, -s));
    const turn = [...ahead, ...up, ...right], place = (p: V3) => add(scale(ahead, p[0]), scale(up, p[1]), scale(right, p[2]), at);

    if (t.high) {
      // the trail lies where the plane has been
      const { p, u } = progs.trail, long = Math.min(6000, t.s);
      gl.useProgram(p);
      gl.bindVertexArray(empty);
      gl.uniform3fv(u.uHead, at); gl.uniform3fv(u.uBack, scale(t.way.go, -1));
      gl.uniform1f(u.uLong, long); gl.uniform1f(u.uF, f.f); gl.uniform1f(u.uMoved, t.s);
      gl.uniform2f(u.uHalf, Math.max(1, f.w / f.h), Math.max(1, f.h / f.w));
      gl.uniform1i(u.uGrain, 3); gl.uniform1i(u.uSky, 9);
      const lit = add(scale(l.color, 0.42), scale(l.low, 0.4), scale(l.top, 0.25));
      gl.uniform3fv(u.uColor, lit.map((x) => Math.min(1, x / (x + 0.35) * 1.3) ** (1 / 2.2)));
      gl.uniform1f(u.uAlpha, alpha * (1 - smooth(0, 12, t.after)) * (0.12 + 0.88 * (1 - l.dark)));
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 82);
      gl.disable(gl.BLEND);
    }
    if (t.after > 0) return;

    // its own shadow, seen from the light
    const from: V3 = [dot(ahead, l.from), dot(up, l.from), dot(right, l.from)], a = norm(cross(from, Math.abs(from[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])), b = cross(from, a), R = 1 / 28;
    const shadowFrom = [0, 1, 2].flatMap((i) => [a[i] * R, b[i] * R, -from[i] * R, 0]).concat(0, 0, 0, 1);
    if (Math.hypot(from[0] - shadowFor[0], from[1] - shadowFor[1], from[2] - shadowFor[2]) > 0.002) {
      shadowFor = from;
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.useProgram(progs.shadow.p);
      gl.uniformMatrix4fv(progs.shadow.u.uShadowFrom, false, shadowFrom);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.bindVertexArray(plane.vao);
      gl.drawElements(gl.TRIANGLES, plane.count, gl.UNSIGNED_SHORT, 0);
      gl.disable(gl.DEPTH_TEST);
    }
    const far = -at[2], { u } = progs.plane;
    // far away, the air between takes some of its contrast
    intoSky(f, boxOf(f, CORNERS.map(place)), alpha * (t.high ? 0.8 : 1), t.high ? 1 : 0, far - 32, far + 32, progs.plane, () => {
      gl.uniformMatrix3fv(u.uTurn, false, turn); gl.uniform3fv(u.uAt, at); gl.uniformMatrix4fv(u.uShadowFrom, false, shadowFrom);
      gl.uniform1i(u.uPaint, 5); gl.uniform1i(u.uGlow, 6); gl.uniform1i(u.uShadow, 8);
      gl.uniform1f(u.uDark, l.dark);
      gl.uniform3fv(u.uTrim, painted ? [0.006, 0.011, 0.038] : [0.004, 0.033, 0.195]); gl.uniform3fv(u.uLine, [0.64, 0.36, 0.08]);
      setLight(u, l, f);
      gl.bindVertexArray(plane.vao);
      gl.drawElements(gl.TRIANGLES, plane.count, gl.UNSIGNED_SHORT, 0);
    });

    // lamps: which ones can be seen depends on where the viewer is
    const you = norm(scale(at, -1)), seen: V3 = [dot(ahead, you), dot(up, you), dot(right, you)], time = t.s / t.way.speed + t.seed;
    const halfW = Math.max(1, f.w / f.h), halfH = Math.max(1, f.h / f.w), size = (t.high ? 0.022 : 0.05) * (0.6 + 0.4 * l.dark);
    // they swell and fade rather than flash: on a screen a real strobe light looks like a fault
    const blink = (every: number, long: number, shift = 0) => { const q = (((time + shift) % every) + every) % every; return smooth(0, long * 0.35, q) * (1 - smooth(long * 0.35, long, q)); };
    const lamps: number[] = [], colors: number[] = [];
    for (const lamp of LIGHTS) {
      const v = place(lamp.at), w = -v[2], edge = lamp.at[2];
      let glow = lamp.kind === 1 ? 0.55 * blink(2.2, 0.7) * (Math.abs(seen[2]) < 0.2 || seen[2] * edge > 0 ? 1 : 0.75)
        : lamp.kind === 2 ? 0.8 * blink(2.2, 0.8, 1.1) * (lamp.at[1] > 0 ? smooth(-0.05, 0.15, seen[1]) : smooth(0.15, -0.05, seen[1]))
        : lamp.kind === 3 ? smooth(0.05, 1, seen[0]) ** 1.5 + 0.03 * smooth(-0.1, 0.3, seen[0])
        : edge ? smooth(-0.05, 0.1, seen[2] * Math.sign(edge)) * smooth(-0.35, -0.1, seen[0]) : smooth(-0.1, 0.25, -seen[0]);
      glow *= alpha * (0.06 + 0.94 * l.dark);
      const r = size * lamp.size;
      lamps.push((v[0] * f.f) / w / halfW, (v[1] * f.f) / w / halfH, r / halfW, r / halfH);
      colors.push(...lamp.color.map((x) => x * glow));
    }
    const L = progs.lamp;
    gl.useProgram(L.p);
    gl.bindVertexArray(empty);
    gl.uniform4fv(L.u['uLamp[0]'], lamps); gl.uniform3fv(L.u['uLampCol[0]'], colors);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, LIGHTS.length);
    gl.disable(gl.BLEND);
  };

  // ---------- birds ----------
  /** Where the flock's middle is after t seconds: along its way, in gentle curves. World axes. */
  const flockAt = (k: Flock, world: ReturnType<typeof worldOf>, t: number): V3 => {
    const p = add(k.way.from, scale(k.way.go, t * k.way.speed));
    return [dot(p, world.right), dot(p, world.up) + k.wave * (0.55 * Math.sin(t * 0.62 + k.seed) + 0.2 * Math.sin(t * 1.3 + k.seed * 3)), dot(p, world.back) + k.wave * 2.6 * Math.sin(t * 0.48 + k.seed * 2)];
  };
  const birdAt = (k: Flock, b: Bird, world: ReturnType<typeof worldOf>, t: number): V3 => {
    const p = flockAt(k, world, t - b.behind / k.way.speed), q = b.seed;
    return [p[0] + 0.35 * Math.sin(t * 0.7 + q * 5), p[1] + b.above + 0.3 * Math.sin(t * 0.9 + q * 7), p[2] + b.side + 0.8 * Math.sin(t * 0.5 + q * 11)];
  };
  const drawFlock = (f: LifeFrame, l: Light, k: Flock) => {
    const alpha = f.amount * (1 - f.air.fog) * (1 - 0.5 * f.air.rain);
    if (alpha < 0.02) return;
    const world = worldOf(f), mid: V3[] = [];
    let near = 1e9, far = 0;
    k.birds.forEach((b, i) => {
      const e = 0.12, p = birdAt(k, b, world, k.t), p0 = birdAt(k, b, world, k.t - e), p1 = birdAt(k, b, world, k.t + e);
      const go = norm(add(p1, scale(p0, -1))), v0 = norm(add(p, scale(p0, -1))), v1 = norm(add(p1, scale(p, -1)));
      const roll = Math.max(-0.75, Math.min(0.75, ((v0[2] * v1[0] - v0[0] * v1[2]) / e) * -1.1)); // it leans into its turns
      // a few beats, then a glide; climbing takes more work
      const work = smooth(-0.35, 0.3, Math.sin(k.t * 0.8 + b.seed * 9) + 0.35 + go[1] * 5);
      flockData.set([...p, b.size, ...go, roll, b.seed * TAU + k.t * b.rate * TAU, work, 0.08 + 0.1 * Math.sin(b.seed * 40)], i * PER);
      const v = add(scale(world.right, p[0]), scale(world.up, p[1]), scale(world.back, p[2]));
      mid.push(v); near = Math.min(near, -v[2]); far = Math.max(far, -v[2]);
    });
    if (near < 4) return;
    const { u } = progs.bird;
    intoSky(f, boxOf(f, mid, (0.85 * f.f) / near), alpha, 0, near - 2, far + 2, progs.bird, () => {
      gl.uniformMatrix3fv(u.uWorld, false, [...world.right, ...world.up, ...world.back]);
      setLight(u, l, f);
      gl.bindVertexArray(bird.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, flockBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, flockData, 0, k.birds.length * PER);
      gl.drawElementsInstanced(gl.TRIANGLES, bird.count, gl.UNSIGNED_SHORT, 0, k.birds.length);
    });
  };

  // ---------- setting off ----------
  /** A height, in units, for something `tall` units high in the sky that can be seen: 0 just below the header, 1 just above the
   *  search box; and how much room there is. Where that is too little (at the end of the page), right in the middle of it. */
  const place = (f: LifeFrame, tall: number, share: number) => {
    const top = unitsDown(f, f.view.top), bottom = unitsDown(f, f.view.bottom), header = (56 * f.dot) / (Math.min(f.w, f.h) / 2), room = top - bottom;
    return { y: room > header + tall ? top - header - tall / 2 - (room - header - tall) * share : (top + bottom) / 2, room };
  };
  const newFlight = (f: LifeFrame, high: boolean): Flight => {
    if (high) { const far = 40 * f.f / rand(0.075, 0.1); return { high, way: wayAcross(f, place(f, 0.05, rand(0, 0.5)).y, far, rand(-0.12, 0.12), 0, (0.085 * far) / f.f, 0.12), s: 0, pitch: 0.03, bank: 0, after: 0, seed: rand(0, 9) }; }
    const far = 40 * f.f / rand(0.64, 0.78), away = Math.random() < 0.5; // climbing away, or coming in to land
    const { y, room } = place(f, 0.26, rand(0.2, 0.8)), steep = Math.min(1, room / 0.8); // flatter where there is little sky
    // unhurried, as a big airliner looks: about 20 seconds from side to side
    return { high, way: wayAcross(f, y, far, away ? rand(4, 15) * DEG : -rand(4, 15) * DEG, (away ? rand(3, 7) : -3) * steep * DEG, (0.23 * far) / f.f, 0.62), s: 0, pitch: (away ? 3 : 5) * DEG, bank: rand(-2, 2) * DEG, after: 0, seed: rand(0, 9) };
  };
  const newFlock = (f: LifeFrame): Flock => {
    const n = Math.round(f.night > 0.56 ? rand(5, 8) : rand(7, touch ? 14 : 18)), far = rand(34, 66), birds: Bird[] = [];
    const long = 1.8 + 0.3 * n, deep = 3 + 0.5 * n, tall = 0.7 + 0.085 * n;
    for (let tries = 0; birds.length < n && tries < n * 30; tries++) {
      const b: Bird = { behind: rand(0, 2 * long), side: rand(-deep, deep), above: rand(-tall, tall), size: rand(0.92, 1.1), seed: Math.random(), rate: rand(2.1, 2.7) };
      if (birds.every((o) => Math.hypot(o.behind - b.behind, (o.above - b.above) * 1.3) > 0.95)) birds.push(b);
    }
    const way = wayAcross(f, place(f, 0.3, rand(0.25, 0.75)).y, far, (Math.random() < 0.5 ? -1 : 1) * rand(22, 50) * DEG, // aslant, so that both wings can be seen
      rand(-0.04, 0.05), (rand(0.4, 0.5) * far) / f.f, 0.3);
    return { way, t: 0, lasts: way.length / way.speed + (2 * long) / way.speed, birds, wave: rand(0.6, 1.3), seed: rand(0, 9) };
  };

  // never more than one of them
  let flight: Flight | null = null, flock: Flock | null = null, begun = false;
  const turn = takeTurns(rand(1.5, 3), PAUSE);

  return {
    get flying() { return !!flight || !!flock; },
    get fast() { return !!flock || (!!flight && !flight.high); },
    step(dt, f) {
      if (HOLD && !begun) {
        begun = true;
        const at = Number(HOLD[2]);
        if (HOLD[1] === 'birds') { flock = newFlock(f); flock.t = flock.lasts * at; } else { flight = newFlight(f, HOLD[1] === 'high'); flight.s = flight.way.length * at; }
      }
      if (HOLD && !HOLD[3]) return;
      if (flight) {
        flight.s += flight.way.speed * dt;
        if (flight.s > flight.way.length) flight.after += dt;
        if (flight.after >= (flight.high ? 12 : 0.01)) flight = null; // a vapour trail stays for a while
      }
      if (flock && (flock.t += dt) > flock.lasts) flock = null;
      const there = !!flight || !!flock;
      if (!there && !painting && wanted() !== painted) repaint().catch((e) => console.warn('space scene:', e)); // the theme has turned: a new livery, before the next one comes
      if (!there && (f.hold || painting)) return;
      const seen = f.air.fog <= 0.5, who = turn(dt, there, { plane: seen, birds: seen && Math.max(f.air.rain, f.air.snow, f.air.storm) < 0.6 });
      if (who === 'plane') flight = newFlight(f, f.air.clouds < 0.7 && Math.random() < 0.3);
      if (who === 'birds') flock = newFlock(f);
    },
    draw(f) {
      const l = lightOf(f);
      if (flight) drawFlight(f, l, flight);
      if (flock) drawFlock(f, l, flock);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, f.w, f.h);
    },
  };
}
