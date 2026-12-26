/**
 * The home page's sky (space-scene.ts) and sea (coast.ts) are two pictures drawn by the same graphics chip.
 * What they need to know of each other so that everything on the page keeps moving smoothly.
 */

/** `flying`: something is flying past in the sky, which needs every frame of the screen: the sea draws in between the sky's
 *  frames then, and neither changes its sharpness. `aloft`: seconds since the camera took off (takeoff.ts), 0 on the
 *  ground: the sea sinks out of the picture as it is, so that the way up through the clouds has the graphics chip to itself. */
export const pace = { flying: false, aloft: 0 };

/** Milliseconds between two pictures of the drifting sky and the rolling sea: about 30 a second. */
const BEAT = 28; // a little less than two frames of a 60 Hz screen
let asked = -1, struck = -1e9, on = false;
/** Whether this frame of the screen (the time its callbacks get) is one to draw in. The same answer for everyone who
 *  asks within a frame, so the page is put together again only half as often as if each kept its own time. */
export function beat(now: number): boolean {
  if (now !== asked) {
    asked = now;
    on = now - struck >= BEAT;
    if (on) struck = now;
  }
  return on;
}

export const middle = (list: number[]) => [...list].sort((a, b) => a - b)[list.length >> 1];

/** Times the graphics chip: how long until it has finished what it has just been asked for. */
export function clockChip(gl: WebGL2RenderingContext, done: (ms: number) => void): void {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  const from = performance.now();
  const look = () => {
    if (gl.isContextLost()) return;
    const ms = performance.now() - from;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED || ms > 200) { gl.deleteSync(fence); done(ms); }
    else setTimeout(look, 2);
  };
  setTimeout(look, 2);
}
