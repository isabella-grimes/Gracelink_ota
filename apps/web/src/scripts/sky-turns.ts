/** Who flies past in the home page's sky, and when (sky-life.ts): airliners and birds take turns, and never share the sky. */
export type Kind = 'plane' | 'birds';

/**
 * Asked before every picture whether something is to set off now. One at a time: an airliner, then birds, then an
 * airliner again, each after a pause of `pause` seconds (from, to) that begins only when the one before has gone.
 * If it is not weather for the one whose turn it is, the other goes instead.
 */
export function takeTurns(first: number, pause: readonly [from: number, to: number], random: () => number = Math.random) {
  let next: Kind = 'plane', wait: number | null = first;
  return (dt: number, someoneThere: boolean, may: Record<Kind, boolean>): Kind | null => {
    if (someoneThere) { wait = null; return null; }
    wait ??= pause[0] + (pause[1] - pause[0]) * random();
    wait = Math.max(0, wait - dt);
    if (wait > 0) return null;
    const other: Kind = next === 'plane' ? 'birds' : 'plane', who = may[next] ? next : may[other] ? other : null;
    if (who) next = who === 'plane' ? 'birds' : 'plane';
    return who;
  };
}
