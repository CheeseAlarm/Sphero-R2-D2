export const clamp = (value, low, high) => Math.min(Math.max(value, low), high);

/** Degrees from 0 up to, but not including, 360. */
export const normalize = (degrees) => (Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : 0);

/** Shortest signed turn from one heading to another, -180 to 180. */
export function turnBetween(from, to) {
  const d = normalize(to - from);
  return d > 180 ? d - 360 : d;
}

// Points are { x, y } in metres on the floor. Y points along heading 0, X to its right.
export const point = (x, y) => ({ x, y });
export const add = (a, b) => point(a.x + b.x, a.y + b.y);
export const subtract = (a, b) => point(a.x - b.x, a.y - b.y);
export const length = (p) => Math.hypot(p.x, p.y);
export const headingOf = (p) => normalize((Math.atan2(p.x, p.y) * 180) / Math.PI);
export const polar = (heading, distance) =>
  point(Math.sin((heading * Math.PI) / 180) * distance, Math.cos((heading * Math.PI) / 180) * distance);
export const pathLength = (points) => points.slice(1).reduce((sum, p, i) => sum + length(subtract(p, points[i])), 0);

/** Turns a stick position (-1 to 1 each way, y up) into a heading and a speed from 0 to 1. */
export function stickToDrive(x, y, deadZone = 0.12) {
  const p = point(x, y);
  const reach = Math.min(length(p), 1);
  if (reach <= deadZone) return { speed: 0, heading: headingOf(p) };
  const t = (reach - deadZone) / (1 - deadZone);
  return { speed: t * t * 0.6 + t * 0.4, heading: headingOf(p) }; // gentle near the centre, full at the rim
}

/** Drops points that add nothing to the shape of a hand-drawn line (Ramer-Douglas-Peucker). */
export function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const first = points[0], last = points.at(-1);
  const line = subtract(last, first), squared = line.x ** 2 + line.y ** 2;
  let worst = 0, index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const v = subtract(points[i], first);
    const t = squared ? clamp((v.x * line.x + v.y * line.y) / squared, 0, 1) : 0;
    const d = Math.hypot(v.x - line.x * t, v.y - line.y * t);
    if (d > worst) [worst, index] = [d, i];
  }
  if (worst <= tolerance) return [first, last];
  return [...simplify(points.slice(0, index + 1), tolerance).slice(0, -1), ...simplify(points.slice(index), tolerance)];
}
