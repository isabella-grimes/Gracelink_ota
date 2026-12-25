/** Rain and snow in front of the sky (space-shader.ts) and the sea (coast-shader.ts). Both have uTime and uSlant, how much the wind leans it. */
export const FALLING = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
// streaks of rain: thin falling lines, each column at its own offset
float streaks(vec2 p, float scale, float speed, float seed, float amount) {
  p.x += p.y * uSlant;
  vec2 g = vec2(p.x * scale, p.y * scale * 0.11);
  float column = floor(g.x);
  g.y += uTime * speed + hash12(vec2(column, seed)) * 17.0;
  float h = hash12(vec2(column, floor(g.y)) + seed), end = 0.3 + 0.4 * h;
  vec2 f = fract(g);
  float line = smoothstep(0.045, 0.0, abs(f.x - 0.2 - 0.6 * hash12(vec2(floor(g.y), column + seed))));
  return line * smoothstep(0.0, end * 0.8, f.y) * smoothstep(end + 0.12, end, f.y) * step(h, 0.25 + 0.6 * amount) * (1.0 - 0.6 * h);
}
float rain(vec2 p, float amount) { return (streaks(p, 13.0, 4.5, 3.0, amount) * 0.3 + streaks(p, 31.0, 5.0, 11.0, amount) * 0.24) * min(1.0, amount * 2.5); }
// snowflakes: soft dots that sway as they fall, every column of them at a speed of its own
float flakes(vec2 p, float scale, float speed, float seed, float amount) {
  p.x += p.y * uSlant + sin(uTime * 0.6 + p.y * 2.3 + seed) * 0.2 / scale;
  vec2 g = p * scale;
  float column = floor(g.x), own = hash12(vec2(column, seed));
  g.y = g.y * 0.8 + uTime * speed * (0.75 + 0.5 * own) + own * 37.0;
  vec2 cell = vec2(column, floor(g.y)), any = hash22(cell + seed);
  float size = 0.035 + 0.1 * any.x * any.x, away = length((fract(g) - 0.2 - 0.6 * any.yx) * vec2(1.0, 1.25));
  return smoothstep(size, size * 0.15, away) * (0.45 + 0.55 * any.y) * step(hash12(cell + seed * 2.3), 0.3 + 0.6 * amount);
}
float snow(vec2 p, float amount) { return min(1.0, flakes(p, 4.3, 0.5, 2.0, amount) + flakes(p, 9.7, 0.7, 5.0, amount) * 0.8 + flakes(p, 21.0, 0.9, 9.0, amount) * 0.6) * 0.85 * min(1.0, amount * 2.5); }`;
