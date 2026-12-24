/**
 * The shapes for scripts/sky-life.ts, worked out in code when they are first needed, so there is nothing to download:
 * a twin-engine airliner in GraceLink's colours and a gull whose wings bend at the shoulder and the wrist.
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
/** Bands of the livery picture (paintLivery): each side of the fuselage, then the fin. */
const SIDE = 0.375;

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
  b.sheet(20, 18, lifting((t) => ({ x: -10.4 - 5.6 * t - 1.6 * (1 - (1 - clamp(t / 0.22)) ** 2), chord: mix(7.6, 2.35, t ** 0.72), y: 1.35 + 6.7 * t, z: 0, thick: 0.085 })),
    M.fin, 1, (t, v) => [Math.abs(2 * v - 1), 2 * SIDE + (1 - t) * 0.25]);
  return b.mesh();
}

/**
 * The airliner's paint, and which parts of it light up at night (windows). One picture holds the left side, the right side
 * (its lettering mirrored, because the nose is on the other hand) and the fin.
 */
export function paintLivery(wide: number): { paint: HTMLCanvasElement; glow: HTMLCanvasElement } {
  const make = () => { const c = document.createElement('canvas'); c.width = wide; c.height = wide / 2; return c; };
  const paint = make(), glow = make(), p = paint.getContext('2d')!, g = glow.getContext('2d')!;
  const W = wide, H = wide / 2, band = SIDE * H;
  const NAVY = '#0e1735', GOLD = '#d2a04c';
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  p.fillStyle = '#eef0f3'; p.fillRect(0, 0, W, H);
  for (const right of [false, true]) {
    const y0 = right ? band : 0, Y = (v: number) => y0 + v * band;
    p.save(); g.save();
    for (const c of [p, g]) { c.beginPath(); c.rect(0, y0, W, band); c.clip(); }
    // the belly in navy, rising over the tail, with a gold line along its edge
    const edge = (c: CanvasRenderingContext2D, lift: number) => { c.beginPath(); c.moveTo(0, Y(0.8 - lift)); c.bezierCurveTo(W * 0.3, Y(0.8 - lift), W * 0.55, Y(0.78 - lift), W * 0.7, Y(0.56 - lift)); c.bezierCurveTo(W * 0.78, Y(0.42 - lift), W * 0.86, Y(0.12 - lift), W * 0.9, Y(-0.05 - lift)); c.lineTo(W, Y(-0.1)); c.lineTo(W, Y(1.1)); c.lineTo(0, Y(1.1)); c.closePath(); };
    p.fillStyle = GOLD; edge(p, 0.022); p.fill();
    p.fillStyle = NAVY; edge(p, 0); p.fill();
    // cabin windows, doors and the cockpit's glass
    for (let x = 0.135; x < 0.8; x += 0.0128) {
      if (Math.abs(x - 0.335) < 0.012 || Math.abs(x - 0.58) < 0.012) continue;
      for (const [c, col] of [[p, '#1a2233'], [g, '#fff']] as const) { c.fillStyle = col; c.beginPath(); c.ellipse(W * x, Y(0.43), W * 0.0029, band * 0.03, 0, 0, 7); c.fill(); }
    }
    p.strokeStyle = 'rgba(40,50,70,.5)'; p.lineWidth = W / 1400;
    for (const x of [0.108, 0.335, 0.58, 0.815]) p.strokeRect(W * (x - 0.009), Y(0.35), W * 0.018, band * 0.27);
    p.fillStyle = '#0a0f1c';
    p.beginPath(); p.moveTo(W * 0.031, Y(0.31)); p.lineTo(W * 0.036, Y(0.02)); p.lineTo(W * 0.05, Y(0.02)); p.lineTo(W * 0.066, Y(0.3)); p.lineTo(W * 0.06, Y(0.39)); p.lineTo(W * 0.036, Y(0.41)); p.closePath(); p.fill();
    // the name, readable from either side
    p.save();
    p.translate(W * 0.292, Y(0.27)); if (right) p.scale(-1, 1);
    p.font = `800 ${band * 0.225}px "Helvetica Neue", Arial, sans-serif`; p.textAlign = 'center'; p.textBaseline = 'middle'; p.fillStyle = NAVY;
    // the paint is stretched round the fuselage, so the letters are drawn wide, with even gaps between them
    const name = [...'GRACELINK'], wides = name.map((ch) => p.measureText(ch).width * 1.45), gap = W * 0.0052;
    let at = -(wides.reduce((a, b) => a + b + gap, -gap)) / 2;
    name.forEach((ch, i) => { p.save(); p.translate(at + wides[i] / 2, 0); p.scale(1.45, 1); p.fillText(ch, 0, 0); p.restore(); at += wides[i] + gap; });
    p.restore();
    p.restore(); g.restore();
  }
  // the fin: navy with the globe and its golden ring
  const fy = 2 * SIDE * H, fh = 0.25 * H;
  const sky = p.createLinearGradient(0, fy, 0, fy + fh); sky.addColorStop(0, '#16224c'); sky.addColorStop(1, NAVY);
  p.fillStyle = sky; p.fillRect(0, fy, W, fh);
  p.save(); p.translate(W * 0.52, fy + fh * 0.46); p.scale(W / 1000, fh / 118);
  const ball = p.createRadialGradient(-60, -9, 5, 0, 0, 170); ball.addColorStop(0, '#f3d596'); ball.addColorStop(1, '#a8742a');
  p.fillStyle = ball; p.beginPath(); p.ellipse(0, 0, 165, 27, 0, 0, 7); p.fill();
  p.strokeStyle = GOLD; p.lineWidth = 7; p.beginPath(); p.ellipse(0, 0, 300, 15, -0.09, 0, 7); p.stroke();
  p.restore();
  return { paint, glow };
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
