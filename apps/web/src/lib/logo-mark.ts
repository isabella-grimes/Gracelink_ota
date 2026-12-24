/**
 * Animated GraceLink emblem: the globe turns west to east and the plane flies round it on the logo's
 * swoosh, passing in front of the globe and then behind it, with its trail streaming out behind.
 *
 * The page itself only has a still picture (brand/mark-*.webp: the emblem at the start of a round).
 * `animateLogoMarks` lays a small canvas over it and draws about 30 pictures a second, only while the
 * emblem is on the screen. That takes about 1% of the processor; as an animated SVG, which it was
 * before, the browser worked out its styles anew for every picture, on every page.
 * Visitors who prefer reduced motion keep the still picture.
 * Map data: Natural Earth (public domain), via the world-atlas package.
 */

export type LogoVariant = 'gold' | 'blue';

/** The emblem's markup, for the site (Astro) and the admin panel (Preact). Its width comes from the page's styles. */
export const logoMark = (variant: LogoVariant) => `<span class="glm" data-glm="${variant}" aria-hidden="true"></span>`;

// Geometry, in units of the 196 x 128 picture.
const W = 196, H = 128, CX = 98, CY = 64, R = 60; // the globe's middle and radius
const ORX = 87, ORY = 25, TILT = (-22 * Math.PI) / 180; // the orbit, rising to the right like the logo's swoosh
const STRIP_W = 288; // the land strip: 360° of longitude; the disc shows 150°
const STRIP_X = CX - ((-15 + 180) / 360) * STRIP_W; // starts with the Atlantic in the middle, as in the logo
const PLANE_W = 32, PLANE_H = 25.3;
const ROUND = 16, SPIN = 60; // seconds: the plane's round, the globe's turn
// The trail is made of strokes that all end at the plane: the short ones are thick and the long ones thin, so it
// tapers; their translucency adds up, so it is solid at the plane and fades towards its end.
const TRAIL_LAYERS = 12, TRAIL_LEN = 0.63, TRAIL_WIDTH = 7.2; // longest layer as a part of the round, thickest layer

type Stops = [at: number, colour: string][];
const LOOKS: Record<LogoVariant, { land: string; plane: string; sea: Stops; shade: Stops; trail: Stops; rim?: Stops }> = {
  gold: {
    land: '/brand/earth-gold.webp', plane: '/brand/plane-gold.webp',
    sea: [[0, 'rgba(10,16,40,.45)'], [1, 'rgba(10,16,40,.45)']],
    shade: [[0, 'rgba(255,246,220,.18)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(4,8,22,.62)']],
    trail: [[0, '#8f6119'], [0.55, '#f4d67f'], [1, '#d6a647']],
    rim: [[0, '#f7dc8c'], [0.55, '#c9973a'], [1, '#8e6220']],
  },
  blue: {
    land: '/brand/earth-white.webp', plane: '/brand/plane-blue.webp',
    sea: [[0, '#4a9af0'], [0.6, '#2468c4'], [1, '#123f8c']],
    shade: [[0, 'rgba(255,255,255,.28)'], [0.5, 'rgba(255,255,255,0)'], [1, 'rgba(10,42,102,.45)']],
    trail: [[0, '#1b4fa3'], [1, '#2f7ce0']],
  },
};

/** the orbit's angle after each 1/256 of its length (evenly spaced angles would make the plane speed up at the ends) */
function orbitAngles(): Float32Array {
  const N = 1024, len = new Float32Array(N + 1), out = new Float32Array(257);
  for (let i = 0; i < N; i++) {
    const a = ((i + 0.5) / N) * 2 * Math.PI;
    len[i + 1] = len[i] + Math.hypot(ORX * Math.sin(a), ORY * Math.cos(a));
  }
  for (let k = 0, i = 0; k <= 256; k++) {
    const want = (k / 256) * len[N];
    while (i < N - 1 && len[i + 1] < want) i++;
    out[k] = ((i + (want - len[i]) / (len[i + 1] - len[i])) / N) * 2 * Math.PI;
  }
  return out;
}

/**
 * Draws the emblem as it is `t` seconds after the start. The trail and the plane are drawn for every picture; the globe
 * turns so slowly that a kept copy of it is good for three.
 */
export function painter(ctx: CanvasRenderingContext2D, look: LogoVariant, land: CanvasImageSource, plane: CanvasImageSource): (t: number, scale: number) => void {
  const L = LOOKS[look], angles = orbitAngles(), kept = document.createElement('canvas'), g = kept.getContext('2d')!;
  const fill = (to: CanvasGradient, stops: Stops) => { for (const [at, c] of stops) to.addColorStop(at, c); return to; };
  const ex = ORX * Math.cos(TILT), ey = ORX * Math.sin(TILT);
  const trail = fill(ctx.createLinearGradient(CX - ex, CY - ey, CX + ex, CY + ey), L.trail);
  const light = (x: number, y: number, r: number, stops: Stops) => fill(g.createRadialGradient(CX + x * R, CY + y * R, 0, CX + x * R, CY + y * R, r * R), stops);
  const sea = light(-0.24, -0.36, 1.6, L.sea), shade = light(-0.28, -0.4, 1.56, L.shade);
  const rim = L.rim && fill(g.createLinearGradient(CX - R, CY - R, CX + R, CY + R), L.rim);
  const disc = new Path2D();
  disc.arc(CX, CY, R, 0, 2 * Math.PI);
  let left = 0, top = 0, keptAt = 0, pictures = 0; // where the kept globe lies, and its scale

  const globe = (t: number, scale: number) => {
    left = Math.floor((CX - R - 1) * scale); top = Math.floor((CY - R - 1) * scale);
    kept.width = kept.height = Math.ceil((2 * R + 2) * scale) + 1; // (also clears it)
    keptAt = scale;
    g.setTransform(scale, 0, 0, scale, -left, -top);
    g.clip(disc);
    g.fillStyle = sea; g.fillRect(CX - R, CY - R, 2 * R, 2 * R);
    const x = STRIP_X + ((t / SPIN) % 1) * STRIP_W;
    g.drawImage(land, x - STRIP_W, CY - R, STRIP_W, 2 * R);
    g.drawImage(land, x, CY - R, STRIP_W, 2 * R);
    g.fillStyle = shade; g.fillRect(CX - R, CY - R, 2 * R, 2 * R);
    if (rim) { g.strokeStyle = rim; g.lineWidth = 3.2; g.stroke(disc); } // its outer half is clipped away
  };
  // the plane goes backwards through the angles: from the right end behind the globe (the first half of a round), then round the front
  const angle = (part: number) => {
    const whole = Math.floor(part), x = (part - whole) * 256, i = Math.floor(x);
    return -(whole * 2 * Math.PI + angles[i] + (angles[i + 1] - angles[i]) * (x - i));
  };
  const strokes = (from: number, to: number, width: number) => {
    ctx.beginPath();
    ctx.ellipse(CX, CY, ORX, ORY, TILT, angle(from), angle(to), true);
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const flyer = (part: number) => {
    const at = angle(part), x = ORX * Math.cos(at), y = ORY * Math.sin(at), c = Math.cos(TILT), s = Math.sin(TILT);
    const size = 1 + (y < 0 ? 0.22 : 0.12) * (y / ORY); // smaller at the back, larger in front
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.translate(CX + x * c - y * s, CY + x * s + y * c);
    ctx.rotate(Math.atan2(-ORY * Math.cos(at), ORX * Math.sin(at)) + TILT);
    ctx.drawImage(plane, (-PLANE_W / 2) * size, (-PLANE_H / 2) * size, PLANE_W * size, PLANE_H * size);
    ctx.restore();
  };

  return (t, scale) => {
    const part = (t / ROUND) % 1;
    if (pictures++ % 3 === 0 || keptAt !== scale) globe(t, scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = trail; ctx.globalAlpha = 0.45;
    const layers = Array.from({ length: TRAIL_LAYERS }, (_, i) => [part - TRAIL_LEN * (1 - i / TRAIL_LAYERS), (TRAIL_WIDTH * (i + 1)) / TRAIL_LAYERS]);
    // all of it first, then the globe over it, then the part on the viewer's side again
    for (const [from, width] of layers) strokes(from, part, width);
    if (part < 0.5) flyer(part);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'destination-out'; ctx.fill(disc); // the golden globe is see-through: nothing behind it
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(kept, left, top); ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.globalAlpha = 0.45;
    for (const [from, width] of layers) {
      if (part > 0.5) strokes(Math.max(from, 0.5), part, width);
      if (from < 0) strokes(Math.max(from, -0.5), Math.min(part, 0), width); // the end of the round before
    }
    if (part >= 0.5) flyer(part);
  };
}

async function start(box: HTMLElement): Promise<void> {
  const look: LogoVariant = box.dataset.glm === 'blue' ? 'blue' : 'gold';
  const picture = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i; };
  const [land, plane] = await Promise.all([picture(LOOKS[look].land), picture(LOOKS[look].plane)]);
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
  if (!ctx) return;
  const paint = painter(ctx, look, land, plane), begin = performance.now();
  let width = 0, seen = false, waiting = false;
  const frame = () => {
    waiting = false;
    if (!seen || !width) return;
    const w = Math.round(width * Math.min(devicePixelRatio || 1, 3)), h = Math.round((w * H) / W);
    if (canvas.width !== w) { canvas.width = w; canvas.height = h; }
    paint((performance.now() - begin) / 1000, w / W);
    if (!canvas.isConnected) { box.append(canvas); box.classList.add('live'); } // the first picture is the still one, moving on
    next();
  };
  const next = () => { if (seen && !waiting) { waiting = true; setTimeout(() => requestAnimationFrame(frame), 25); } };
  new ResizeObserver(([e]) => { width = e.contentRect.width; next(); }).observe(box);
  new IntersectionObserver((all) => { seen = all[all.length - 1].isIntersecting; next(); }).observe(box);
}

/** Sets the emblems on the page (or in `root`) moving. Can be called again after new ones appear. */
export function animateLogoMarks(root: ParentNode = document): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll<HTMLElement>('.glm:not([data-on])').forEach((box) => {
    box.dataset.on = '';
    start(box).catch(() => { /* a picture did not load: the still one stays */ });
  });
}
