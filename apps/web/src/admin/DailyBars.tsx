import { useEffect, useRef, useState } from 'preact/hooks';

/** One bar per day for one measure (one series, one axis). It is drawn as wide as its place on the screen, so the bars use
 *  the room there is and the text keeps its size, from a phone to a very large screen. */
export function DailyBars({ rows, label, total, format, empty = 'No data in this period.' }: { rows: { day: string; value: number }[]; label: string; total?: string; format: (v: number) => string; empty?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(380);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setW(Math.max(220, Math.round(el.clientWidth / (parseFloat(getComputedStyle(document.documentElement).fontSize) / 14))));
    const sizes = new ResizeObserver(fit);
    sizes.observe(el);
    return () => sizes.disconnect();
  }, [rows.length > 0]);
  const max = Math.max(1, ...rows.map((r) => r.value));
  const p = 10 ** Math.floor(Math.log10(max)), m = max / p;
  const nice = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
  const ticks = [0, 0.5, 1].map((f) => ({ v: nice * f, text: format(nice * f) }));
  const H = W > 700 ? 200 : 150, padB = 20, padT = 10, padL = 12 + 6.4 * Math.max(...ticks.map((t) => t.text.length));
  const bw = (W - padL) / Math.max(1, rows.length), barW = Math.max(2, Math.min(24, bw - 2));
  const y = (v: number) => padT + (H - padT - padB) * (1 - v / nice);
  const date = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const every = Math.max(1, Math.ceil(72 / bw)); // a date under every so many bars
  const h = hover !== null ? rows[hover] : null;
  const pos = hover === null ? 0 : ((padL + hover * bw + bw / 2) / W) * 100;
  return (
    <figure class="chart">
      <figcaption>{label} {total !== undefined && <span class="muted">· total {total}</span>}</figcaption>
      {rows.length === 0 ? <p class="muted">{empty}</p> : (
        <div class="chart-wrap" ref={box}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} per day`} onMouseLeave={() => setHover(null)}>
            {ticks.map((t) => (
              <g>
                <line x1={padL} x2={W} y1={y(t.v)} y2={y(t.v)} class="gridline" />
                <text x={padL - 6} y={y(t.v) + 4} class="axis" text-anchor="end">{t.text}</text>
              </g>
            ))}
            {rows.map((d, i) => {
              const x = padL + i * bw + (bw - barW) / 2, top = y(d.value), base = H - padB, r = Math.min(4, barW / 2, base - top);
              return (
                <g onMouseEnter={() => setHover(i)}>
                  <rect x={padL + i * bw} y={padT} width={bw} height={H - padT - padB} fill="transparent" />
                  {d.value > 0 && <path d={`M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z`} class={'bar' + (hover === i ? ' hot' : '')} />}
                </g>
              );
            })}
            <line x1={padL} x2={W} y1={H - padB} y2={H - padB} class="base" />
            {rows.map((d, i) => i % every === 0 && padL + i * bw < W - 34 && <text x={padL + i * bw} y={H - 4} class="axis">{date(d.day)}</text>)}
          </svg>
          {h && <div class="tip" style={{ left: `${pos}%`, transform: `translate(${pos > 75 ? -100 : pos < 25 ? 0 : -50}%, -100%)` }}><strong>{date(h.day)}</strong><br />{label}: {format(h.value)}</div>}
        </div>
      )}
    </figure>
  );
}
