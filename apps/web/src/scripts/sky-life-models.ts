/**
 * The shapes for scripts/sky-life.ts, worked out in code when they are first needed, so there is nothing to download:
 * a twin-engine airliner that carries GraceLink's logo and a gull whose wings bend at the shoulder and the wrist.
 * Metres; x points forward, y up, z to the right.
 */
import type { V3 } from './vec';

export interface Mesh { data: Float32Array; index: Uint16Array }
/** Numbers per vertex: position 3, normal 3, uv 2, material 1, extra 1 (birds: metres out along the wing, signed; 0 on the body). */
export const STRIDE = 10;
/** Materials, as the shader knows them. */
export const M = { fuselage: 0, wing: 1, fin: 2, nacelle: 3, dark: 4, metal: 5, body: 6, feather: 7, beak: 8 };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a)); return k * k * (3 - 2 * k); };
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

class Builder {
  data: number[] = [];
  index: number[] = [];

  /**
   * A curved sheet from a function of (u, v), both 0..1. Normals come from the function itself, so neighbouring
   * sheets join without a visible seam. `out` flips them when the sheet would otherwise face inwards.
   */
  sheet(nu: number, nv: number, f: (u: number, v: number) => V3, material: number, out: 1 | -1, uv: (u: number, v: number) => [number, number] = (u, v) => [u, v], extra: (u: number, v: number) => number = () => 0): void {
    const base = this.data.length / STRIDE, e = 1e-3;
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const u = i / nu, v = j / nv, p = f(u, v);
      const a = f(Math.min(1, u + e), v), b = f(Math.max(0, u - e), v), c = f(u, Math.min(1, v + e)), d = f(u, Math.max(0, v - e));
      const du = [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dv = [c[0] - d[0], c[1] - d[1], c[2] - d[2]];
      let n = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]];
      const len = Math.hypot(n[0], n[1], n[2]);
      n = len > 1e-12 ? n.map((x) => (x / len) * out) : [u < 0.5 ? 1 : -1, 0, 0]; // the tip of a nose or a tail
      const t = uv(u, v);
      this.data.push(...p, n[0], n[1], n[2], t[0], t[1], material, extra(u, v));
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const k = base + i * (nv + 1) + j;
      this.index.push(k, k + 1, k + nv + 1, k + 1, k + nv + 2, k + nv + 1);
    }
  }

  /** A tube of changing radius along x. */
  tube(nu: number, nv: number, ring: (u: number) => { x: number; r: number; y?: number; z?: number; flat?: number }, material: number, out: 1 | -1 = 1): void {
    this.sheet(nu, nv, (u, v) => {
      const s = ring(u), a = v * 2 * Math.PI;
      return [s.x, (s.y ?? 0) + s.r * (s.flat ?? 1) * Math.cos(a), (s.z ?? 0) + s.r * Math.sin(a)];
    }, material, out);
  }

  mesh(): Mesh { return { data: new Float32Array(this.data), index: new Uint16Array(this.index) }; }
}

/** Half the thickness of a wing section at x (0 front, 1 back), as a share of its length (NACA four-digit). */
const section = (x: number, thick: number) => 5 * thick * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);

interface Span { x: number; chord: number; y: number; z: number; thick: number }
/**
 * A wing, tail or fin: sections strung along a curve. v runs from the back edge over the top to the front and back
 * underneath. The thickness stands square to the curve, so a wing can turn up into its tip.
 */
function lifting(at: (t: number) => Span) {
  return (t: number, v: number): V3 => {
    const s = at(t), e = 0.004, a = at(Math.max(0, t - e)), b = at(Math.min(1, t + e));
    const dy = b.y - a.y, dz = b.z - a.z, l = Math.hypot(dy, dz) || 1;
    const k = Math.abs(2 * v - 1), x = 0.5 - 0.5 * Math.cos(Math.PI * k), h = (v < 0.5 ? 1 : -0.8) * section(x, s.thick) * s.chord;
    return [s.x - x * s.chord, s.y + (h * dz) / l, s.z - (h * dy) / l];
  };
}

// ---------- the airliner ----------
export const PLANE_LENGTH = 40;
const R = 2.02;
/** The fuselage at s (0 nose, 1 tail): where, how wide, and how high its middle lies. */
function hull(s: number): { x: number; r: number; y: number } {
  const x = PLANE_LENGTH / 2 - PLANE_LENGTH * s;
  if (s < 0.15) { const q = 1 - s / 0.15; return { x, r: R * (1 - q ** 2.05) ** 0.6, y: -0.46 * q * q }; }
  const q = clamp((s - 0.62) / 0.38), r = R * (1 - 0.93 * q ** 1.75);
  return { x, r, y: (R - r) * 0.74 };
}
/** Bands of the livery picture (paintLivery): each side of the fuselage, then the fin, once for each of its sides. */
const SIDE = 0.3;
/** What the fin's part of the picture covers, in metres: from its foremost point backwards, and from its top down. */
const FIN = { front: -10.3, long: 9.8, top: 8.2, tall: 7 };

/** Lights: place, colour, size, kind (0 always on, 1 white flashes, 2 red beacon, 3 headlights shining forward). */
export const LIGHTS: { at: V3; color: V3; size: number; kind: 0 | 1 | 2 | 3 }[] = [
  { at: [-5.6, 1.5, -17.9], color: [1, 0.09, 0.06], size: 1, kind: 0 }, { at: [-5.6, 1.5, 17.9], color: [0.08, 1, 0.35], size: 1, kind: 0 },
  { at: [-6.4, 1.5, -17.9], color: [1, 1, 1], size: 2.1, kind: 1 }, { at: [-6.4, 1.5, 17.9], color: [1, 1, 1], size: 2.1, kind: 1 },
  { at: [-20.1, 1.6, 0], color: [1, 0.97, 0.9], size: 0.9, kind: 0 },
  { at: [1, 2.3, 0], color: [1, 0.05, 0.03], size: 1.7, kind: 2 }, { at: [1, -2.7, 0], color: [1, 0.05, 0.03], size: 1.7, kind: 2 },
  { at: [4.9, -1, -2.4], color: [1, 0.96, 0.86], size: 2.6, kind: 3 }, { at: [4.9, -1, 2.4], color: [1, 0.96, 0.86], size: 2.6, kind: 3 },
];

export function airliner(): Mesh {
  const b = new Builder();
  // each side by itself, with its own band of the livery; more rings where the nose curves
  for (const side of [1, -1] as const) {
    b.sheet(72, 20, (u, v) => { const s = hull(u ** 1.35), a = v * Math.PI; return [s.x, s.y + 1.03 * s.r * Math.cos(a), side * s.r * Math.sin(a)]; },
      M.fuselage, side === 1 ? 1 : -1, (u, v) => [u ** 1.35, (side === 1 ? SIDE : 0) + (0.01 + 0.98 * v) * SIDE]);
  }
  // the bulge where the wings go through
  b.tube(20, 20, (u) => ({ x: 7.2 - 13.4 * u, r: 2.16 * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 4)), y: -1.0, flat: 0.62 }), M.wing);
  for (const side of [1, -1] as const) {
    const out = side === 1 ? -1 : 1;
    // wing: swept, straight back edge near the body, bending up with the load, curling into its tip
    b.sheet(40, 22, lifting((t) => {
      const w = clamp(t / 0.88), up = clamp((t - 0.88) / 0.12), z = 0.4 + 16.7 * w + 0.95 * Math.sin((up * Math.PI) / 2);
      const chord = z < 6 ? mix(7.9, 4.35, z / 6) : z < 17.1 ? mix(4.35, 1.65, (z - 6) / 11.1) : mix(1.65, 0.55, up);
      return { x: 5.5 - 0.565 * z - 1.5 * up ** 1.5, chord, y: -1.2 + 0.085 * z + 1.15 * w ** 2.4 + 2.0 * (1 - Math.cos((up * Math.PI) / 2)), z: side * z, thick: mix(0.135, 0.095, w) };
    }), M.wing, out as 1 | -1, (t, v) => [t, v]);
    b.sheet(14, 14, lifting((t) => ({ x: -13.6 - 3.95 * t, chord: mix(3.9, 1.5, t), y: 0.95 + 0.62 * t, z: side * 6.4 * t, thick: 0.095 })), M.wing, out as 1 | -1, () => [0.5, 0.3]);
    // engine: cowling, the inside of the intake, the fan, the hot end
    const z = side * 5.85, y = -2.5;
    b.tube(18, 24, (u) => ({ x: 6.1 - 4.7 * u, r: 1.02 + 0.2 * Math.sin(Math.PI * Math.min(1, u * 1.25)) ** 0.8 - 0.26 * smooth(0.55, 1, u), y, z }), M.nacelle);
    b.tube(8, 24, (u) => ({ x: 6.1 - 1.1 * u, r: 1.02 - 0.09 * smooth(0, 0.35, u), y, z }), M.dark, -1);
    b.tube(6, 24, (u) => ({ x: 5.0 + 0.4 * (1 - Math.min(1, u * 2.6)), r: 0.94 * u, y, z }), M.dark, -1);
    b.tube(10, 18, (u) => ({ x: 1.6 - 1.9 * u, r: 0.72 * (1 - 0.86 * u ** 1.4), y, z }), M.metal);
    b.sheet(6, 12, lifting((t) => ({ x: mix(4.6, 2.5, t), chord: mix(3.7, 4.2, t), y: mix(-1.55, -0.62, t), z, thick: 0.09 })), M.wing, 1, () => [0.5, 0.3]);
    // the long pods under the wing that hide the flap tracks
    for (const [pz, px] of [[4.4, -1.9], [7.9, -2.6], [11.3, -3.9]]) {
      b.tube(10, 10, (u) => ({ x: px + 1.7 - 3.2 * u, r: 0.23 * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 2)), y: -1.42 + 0.085 * pz + 1.15 * (pz / 17) ** 2.4, z: side * pz }), M.wing);
    }
  }
  // fin; its foot runs forward into the back of the fuselage
  const fin = lifting((t) => ({ x: -10.4 - 5.6 * t - 1.6 * (1 - (1 - clamp(t / 0.22)) ** 2), chord: mix(7.6, 2.35, t ** 0.72), y: 1.35 + 6.7 * t, z: 0, thick: 0.085 }));
  for (const half of [0, 1] as const) { // the left side, then the right one; painted flat from the side, so that the logo keeps its shape
    const f = (t: number, v: number) => fin(t, (v + half) / 2);
    b.sheet(20, 10, f, M.fin, 1, (t, v) => { const q = f(t, v), back = (FIN.front - q[0]) / FIN.long; return [half ? 1 - back / 2 : back / 2, 2 * SIDE + ((FIN.top - q[1]) / FIN.tall) * (1 - 2 * SIDE)]; });
  }
  return b.mesh();
}

/** The logo's pictures for the paint; one that could not be loaded is left out. */
export interface LogoArt { word: HTMLImageElement | null; land: HTMLImageElement | null; plane: HTMLImageElement | null }
/** Where the lines of the wordmark lie in its picture (brand/wordmark-*-tag.webp, 480 wide): from, height. */
const LINES = { top: [0, 20], name: [27, 62], bottom: [104, 19] } as const;

/**
 * The airliner's paint, and which parts of it light up at night (red: windows, green: the lettering). One picture holds
 * the right side of the fuselage, the left side (its lettering mirrored, because the nose is on the other hand) and the
 * fin, once for each side. `dark`: navy with the golden logo, for the dark theme; otherwise white with the blue one.
 */
export function paintLivery(wide: number, dark: boolean, art: LogoArt): { paint: HTMLCanvasElement; glow: HTMLCanvasElement } {
  const W = wide, H = Math.round(wide * 0.625), band = SIDE * H;
  const make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const paint = make(), glow = make(), p = paint.getContext('2d')!, g = glow.getContext('2d')!;
  const body = dark ? '#121b3b' : '#eef0f3', belly = dark ? '#070c1e' : '#0d337a', line = dark ? '#d8b25e' : '#c4862c';
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  p.fillStyle = body; p.fillRect(0, 0, W, H);
  // the lettering as light only, for the night
  const lit = document.createElement('canvas');
  if (art.word) {
    lit.width = art.word.naturalWidth; lit.height = art.word.naturalHeight;
    const c = lit.getContext('2d')!;
    c.drawImage(art.word, 0, 0); c.globalCompositeOperation = 'source-in'; c.fillStyle = '#0f0'; c.fillRect(0, 0, lit.width, lit.height);
  }
  for (const right of [false, true]) {
    const y0 = right ? band : 0, Y = (v: number) => y0 + v * band;
    p.save(); g.save();
    for (const c of [p, g]) { c.beginPath(); c.rect(0, y0, W, band); c.clip(); c.imageSmoothingQuality = 'high'; }
    // the belly, rising towards the tail, with a line along its edge
    const edge = (lift: number) => { p.beginPath(); p.moveTo(0, Y(0.82 - lift)); p.bezierCurveTo(W * 0.35, Y(0.83 - lift), W * 0.66, Y(0.82 - lift), W * 0.8, Y(0.66 - lift)); p.bezierCurveTo(W * 0.88, Y(0.55 - lift), W * 0.94, Y(0.4 - lift), W, Y(0.3 - lift)); p.lineTo(W, Y(1.1)); p.lineTo(0, Y(1.1)); p.closePath(); };
    p.fillStyle = line; edge(0.02); p.fill();
    p.fillStyle = belly; edge(0); p.fill();
    // cabin windows, doors and the cockpit's glass
    for (let x = 0.135; x < 0.8; x += 0.0128) {
      if (Math.abs(x - 0.335) < 0.012 || Math.abs(x - 0.58) < 0.012) continue;
      for (const [c, col] of [[p, dark ? '#05070f' : '#1a2233'], [g, '#f00']] as const) { c.fillStyle = col; c.beginPath(); c.ellipse(W * x, Y(0.44), W * 0.0029, band * 0.028, 0, 0, 7); c.fill(); }
    }
    p.strokeStyle = dark ? 'rgba(150,165,205,.35)' : 'rgba(40,50,70,.4)'; p.lineWidth = W / 1600;
    for (const x of [0.108, 0.335, 0.58, 0.815]) p.strokeRect(W * (x - 0.009), Y(0.35), W * 0.018, band * 0.27);
    p.fillStyle = '#0a0f1c';
    p.beginPath(); p.moveTo(W * 0.031, Y(0.31)); p.lineTo(W * 0.036, Y(0.02)); p.lineTo(W * 0.05, Y(0.02)); p.lineTo(W * 0.066, Y(0.3)); p.lineTo(W * 0.06, Y(0.39)); p.lineTo(W * 0.036, Y(0.41)); p.closePath(); p.fill();
    // the logo's name above the windows and its two small lines, one behind the other, below them; readable from either side
    if (art.word) for (const [c, img] of [[p, art.word], [g, lit]] as const) {
      const row = ([from, high]: readonly [number, number], s: number, v: number, long: number) => {
        const k = art.word!.naturalWidth / 480, tall = ((high / 480) * long * PLANE_LENGTH) / ((Math.PI * 1.02 * R) / 0.98); // same scale along and round the fuselage
        c.save();
        c.translate(W * s, Y(v));
        if (right) { c.translate(W * long, 0); c.scale(-1, 1); }
        c.drawImage(img, 0, from * k, 480 * k, high * k, 0, 0, W * long, tall * band);
        c.restore();
      };
      row(LINES.name, 0.128, 0.085, 0.43);
      row(LINES.top, right ? 0.44 : 0.13, 0.515, 0.31);
      row(LINES.bottom, right ? 0.13 : 0.44, 0.515, 0.31);
    }
    p.restore(); g.restore();
  }
  // the fin, with the logo's globe and the little plane flying round it, always towards the nose
  const fy = 2 * SIDE * H, fh = H - fy;
  for (const right of [true, false]) {
    p.save();
    p.beginPath(); p.rect(right ? W / 2 : 0, fy, W / 2, fh); p.clip();
    const back = p.createLinearGradient(0, fy, 0, fy + fh);
    back.addColorStop(0, dark ? '#1b2859' : '#fbfcfe'); back.addColorStop(1, body);
    p.fillStyle = back; p.fillRect(0, fy, W, fh);
    // from here on in metres, from the corner of the fin's area
    p.translate(right ? W / 2 : 0, fy); p.scale(W / 2 / FIN.long, fh / FIN.tall);
    const at = [-17.35, 3.62];
    p.translate(right ? at[0] - (FIN.front - FIN.long) : FIN.front - at[0], FIN.top - at[1]);
    emblem(p, 1.45, right ? 1 : -1, dark, art, dark ? '#16214a' : '#f5f7fa');
    p.restore();
  }
  return { paint, glow };
}

/** The logo's globe with the swoosh and the plane, of radius r round 0; `way`: 1 the plane is at the right, -1 at the left. */
function emblem(p: CanvasRenderingContext2D, r: number, way: 1 | -1, dark: boolean, art: LogoArt, ground: string): void {
  const fade = (stops: string[], x0: number, y0: number, x1: number, y1: number) => { const l = p.createLinearGradient(x0, y0, x1, y1); stops.forEach((c, i) => l.addColorStop(i / (stops.length - 1), c)); return l; };
  const disc = () => { p.beginPath(); p.arc(0, 0, r, 0, 7); };
  p.imageSmoothingQuality = 'high';
  if (!dark) { const sea = p.createRadialGradient(-0.25 * r, -0.35 * r, 0, 0, 0, r); sea.addColorStop(0, '#4a9af0'); sea.addColorStop(0.6, '#2468c4'); sea.addColorStop(1, '#123f8c'); p.fillStyle = sea; disc(); p.fill(); }
  // the land, from America to Arabia, as in the logo (the picture is the whole Earth, 4.8 r wide)
  p.save(); disc(); p.clip(); if (art.land) p.drawImage(art.land, -2.04 * r, -r, 4.8 * r, 2 * r); p.restore();
  if (dark) { p.strokeStyle = fade(['#f7dc8c', '#c9973a', '#a87a2c'], -r, -r, r, r); p.lineWidth = 0.05 * r; p.beginPath(); p.arc(0, 0, 0.975 * r, 0, 7); p.stroke(); }
  // the swoosh: from the plane, round the front of the globe and out behind it, thinning at both ends
  p.save();
  p.scale(way, 1); p.rotate(-22 * Math.PI / 180);
  const edge = (side: 1 | -1, q: number): [number, number] => { const a = Math.PI * 1.3 * q, w = side * 0.085 * r * Math.min(1, 0.3 + 1.6 * q) * (1 - smooth(0.72, 1, q)); return [(1.45 * r + w) * Math.cos(a), (0.42 * r + w) * Math.sin(a)]; };
  p.beginPath();
  for (let i = 0; i <= 60; i++) p.lineTo(...edge(1, i / 60));
  for (let i = 60; i >= 0; i--) p.lineTo(...edge(-1, i / 60));
  p.closePath();
  p.strokeStyle = ground; p.lineWidth = 0.09 * r; p.lineJoin = 'round'; p.stroke();
  p.fillStyle = dark ? fade(['#a8742a', '#f6dc8d', '#e0b45c'], -1.45 * r, 0, 1.45 * r, 0) : fade(['#1b4fa3', '#2f7ce0'], -1.45 * r, 0, 1.45 * r, 0); p.fill();
  if (art.plane) { p.translate(1.47 * r, -0.1 * r); p.rotate(-28 * Math.PI / 180); p.drawImage(art.plane, -0.4 * r, -0.316 * r, 0.8 * r, 0.632 * r); }
  p.restore();
}

// ---------- the gull ----------
/** Half of its wing span, from the shoulder, and where the wing bends. */
export const WING = { shoulder: 0.045, wrist: 0.27, tip: 0.66 };

export function gull(): Mesh {
  const b = new Builder();
  // body with the head drawn in, seen in flight as one smooth shape
  b.tube(22, 14, (u) => {
    const x = 0.25 - 0.47 * u, body = 0.062 * Math.sin(Math.PI * clamp((u - 0.1) / 0.92)) ** 0.75, head = 0.043 * Math.sqrt(Math.max(0, 1 - ((u - 0.115) / 0.115) ** 2));
    return { x, r: Math.max(body * smooth(0.08, 0.34, u), head, 0.002), y: 0.018 * smooth(0.3, 0, u), flat: 0.92 };
  }, M.body);
  b.tube(6, 8, (u) => ({ x: 0.31 - 0.07 * u, r: 0.015 * u ** 0.8, y: 0.016, flat: 0.8 }), M.beak);
  // tail, a flat fan
  for (const up of [1, -1] as const) b.sheet(6, 8, (u, v) => [-0.17 - 0.16 * u, 0.004 * up * (1 - u) + 0.004, (v - 0.5) * mix(0.05, 0.17, u)], M.body, (up * -1) as 1 | -1);
  for (const side of [1, -1] as const) for (const up of [1, -1] as const) {
    b.sheet(22, 8, (t, v) => {
      const w = mix(WING.shoulder, WING.tip, t), k = clamp((w - WING.wrist) / (WING.tip - WING.wrist));
      // front edge forward to the wrist, then swept back to a point
      const front = 0.075 + 0.075 * smooth(WING.shoulder, WING.wrist, w) - 0.2 * k ** 1.35, chord = w < WING.wrist ? mix(0.155, 0.15, w / WING.wrist) : 0.15 * (1 - k ** 1.9) ** 0.8 + 0.006;
      return [front - v * chord, up * chord * 0.1 * Math.sin(Math.PI * v ** 0.6) * (1 - 0.6 * k) + chord * 0.1 * Math.sin(Math.PI * v), side * w];
    }, M.feather, (side * up) as 1 | -1, (t, v) => [t, up === 1 ? v : v + 2], (t) => side * mix(WING.shoulder, WING.tip, t));
  }
  return b.mesh();
}
