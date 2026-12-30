import { button, choices, h, note, setText, sharpCanvas, toggle, track } from './dom.js';
import { allowMotion, lookDirection, watchMotion } from './sensors.js';
import { randomSound } from '../core/catalog.js';
import { clamp, turnBetween } from '../core/geometry.js';

// An invented starship drawn in glowing lines. You stand in the middle of a room; the droid's dome turns to face wherever you look.
// Coordinates are metres: x to the right, y up, z forward. The eye is at the origin, 1.5 m above the floor.

const TAU = Math.PI * 2, FLOOR = -1.5, CEILING = 1.6;
const BLUE = '#5fc3ff', AMBER = '#ffb454', GREEN = '#7dffb0', DIM = '#2d6f9c', RED = '#ff6b5e';
const circle = (n, at) => Array.from({ length: n + 1 }, (_, i) => at((i / n) * TAU));

function box(cx, cy, cz, w, height, d, turn = 0) {
  const corner = (x, y, z) => [cx + (x * Math.cos(turn) + z * Math.sin(turn)) * 0.5, cy + (y * height) / 2, cz + (z * Math.cos(turn) - x * Math.sin(turn)) * 0.5];
  const ring = (y) => [[-w, -d], [w, -d], [w, d], [-w, d], [-w, -d]].map(([x, z]) => corner(x, y, z));
  return [ring(-1), ring(1), ...[0, 1, 2, 3].map((i) => [ring(-1)[i], ring(1)[i]])];
}
const column = (x, z, r) => [FLOOR, CEILING].map((y) => circle(12, (a) => [x + Math.cos(a) * r, y, z + Math.sin(a) * r]))
  .concat([0, 1, 2, 3].map((i) => [FLOOR, CEILING].map((y) => [x + Math.cos((i * TAU) / 4) * r, y, z + Math.sin((i * TAU) / 4) * r])));

/** Eight walls, a floor grid and a ceiling ring. */
function shell() {
  const wall = (y, r = 4) => circle(8, (a) => [Math.sin(a + TAU / 16) * r, y, Math.cos(a + TAU / 16) * r]);
  const lines = [wall(FLOOR), wall(CEILING), wall(-0.6), wall(1.2), wall(CEILING, 2)];
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8 + TAU / 16, x = Math.sin(a), z = Math.cos(a);
    lines.push([[x * 4, FLOOR, z * 4], [x * 4, CEILING, z * 4], [x * 2, CEILING, z * 2]]);
  }
  for (let i = -3; i <= 3; i++) {
    const reach = Math.sqrt(16 - i * i) * 0.94;
    lines.push([[i, FLOOR, -reach], [i, FLOOR, reach]], [[-reach, FLOOR, i], [reach, FLOOR, i]]);
  }
  return [DIM, lines];
}

const spot = (x, y, z, title, fact) => ({ at: [x, y, z], title, fact });

export const ROOMS = {
  Cockpit: {
    stars: true,
    shapes: () => [shell(),
      [BLUE, [[[-1.5, -0.3, 3.7], [1.5, -0.3, 3.7], [1.1, 1.3, 3.7], [-1.1, 1.3, 3.7], [-1.5, -0.3, 3.7]], [[-0.5, -0.3, 3.7], [-0.36, 1.3, 3.7]], [[0.5, -0.3, 3.7], [0.36, 1.3, 3.7]]]],
      [AMBER, [...box(0, -1, 2.9, 3, 0.7, 0.7), ...[-1.1, -0.55, 0, 0.55, 1.1].flatMap((x) => box(x, -0.6, 2.8, 0.3, 0.08, 0.3))]],
      [BLUE, [-0.8, 0.8].flatMap((x) => [...box(x, -1, 1.9, 0.6, 0.15, 0.6), ...box(x, -0.5, 1.6, 0.6, 0.9, 0.1)])],
      [AMBER, [circle(40, (a) => [-16 + Math.cos(a) * 9, 15 + Math.sin(a) * 9, 60]), circle(40, (a) => [-16 + Math.cos(a) * 15, 15 + Math.sin(a) * 3 + Math.cos(a) * 4, 60 - Math.sin(a) * 8])]]],
    spots: [
      spot(-0.9, 0.8, 3.4, 'Ringed planet', 'Saturn is not the only planet with rings. Jupiter, Uranus and Neptune have them too, but theirs are thin and dark.'),
      spot(0.7, -0.45, 2.7, 'Navigation', 'Spacecraft find their way with star trackers: cameras that compare the stars they see with a map stored on board.'),
      spot(3.4, 0, -0.4, 'Life support', 'On the International Space Station, water is recycled from breath, sweat and urine, and used again for drinking.'),
      spot(-3.4, 0, -0.6, 'Radio', 'Radio signals travel at the speed of light. Even so, a message to Mars takes between about 3 and 22 minutes.'),
    ],
  },
  'Engine room': {
    shapes: (t) => [shell(),
      [AMBER, column(0, 2.9, 0.5)],
      [RED, [-1.1, -0.5, 0.1, 0.7, 1.3].map((y, i) => circle(20, (a) => [Math.cos(a) * (0.75 + Math.sin(t * 2 + i) * 0.1), y, 2.9 + Math.sin(a) * (0.75 + Math.sin(t * 2 + i) * 0.1)]))],
      [BLUE, [-1.4, -0.7, 0, 0.7, 1.4].flatMap((z) => column(3.4, z, 0.12))],
      [GREEN, [-1.4, -0.7, 0, 0.7, 1.4].flatMap((z) => column(-3.4, z, 0.1))],
      [AMBER, box(0, -1, -3, 2.4, 0.9, 0.7)]],
    spots: [
      spot(0, 0.2, 2.1, 'Reactor', 'The Voyager probes, launched in 1977, are powered by the heat of decaying plutonium.'),
      spot(3, 0.1, 0, 'Coolant', 'In space there is no air to carry heat away. Spacecraft get rid of it by glowing in infrared from large radiators.'),
      spot(-3, 0.1, 0, 'Ion drive', 'Real ion engines push about as hard as a sheet of paper resting on your hand, but they can keep pushing for years.'),
      spot(0.3, -0.4, -2.8, 'Tools', 'Astronauts tie their tools on. One tool bag lost on a spacewalk in 2008 circled Earth for months.'),
    ],
  },
  'Cargo hold': {
    shapes: (t) => [shell(),
      [AMBER, [[-2.4, 2.2, 0.9], [-1.4, 2.8, 0.6], [2.7, -1.6, 0.7]].flatMap(([x, z, s], i) => box(x, FLOOR + s / 2, z, s, s, s, i * 0.5))],
      [BLUE, [[2.4, 2, 1.1], [-2.6, -1.9, 0.9]].flatMap(([x, z, s], i) => box(x, FLOOR + s / 2, z, s, s, s, 0.3 + i)).concat(box(2.4, FLOOR + 1.4, 2, 0.6, 0.6, 0.6, 0.8))],
      [GREEN, [-3, -2.7, -2.4, -2.1].flatMap((x, i) => [[[x, FLOOR + 0.9, -1.9], [x + Math.sin(t + i) * 0.05, FLOOR + 1.3, -1.9], [x + 0.12, FLOOR + 1.45, -1.9]], [[x, FLOOR + 1.1, -1.9], [x - 0.12, FLOOR + 1.3, -1.9]]])],
      [BLUE, [circle(24, (a) => [Math.cos(a) * 0.95, Math.sin(a) * 1.2 - 0.2, 3.7]), circle(24, (a) => [Math.cos(a) * 0.75, Math.sin(a) - 0.2, 3.7]), [[0, 0.8, 3.7], [0, -1.2, 3.7]]]]],
    spots: [
      spot(0, 0, 3.3, 'Airlock', 'An airlock has two doors that are never open together, so the crew can step outside without losing the ship’s air.'),
      spot(-1.9, -0.4, 1.9, 'Crates', 'In orbit a crate weighs nothing, but it is still hard to start and stop. Its mass has not changed.'),
      spot(2.2, 0.5, 1.8, 'Repair robots', 'The rover Curiosity landed on Mars in 2012 and drives with six wheels, each with its own motor.'),
      spot(-2.4, 0.2, -1.7, 'Garden', 'Astronauts have grown and eaten lettuce on the International Space Station.'),
    ],
  },
};

const STARS = Array.from({ length: 160 }, (_, i) => {
  const a = ((i * 0.618) % 1) * 1.6 - 0.8, b = ((i * 0.414) % 1) * 0.9 - 0.2;
  return [Math.sin(a) * 100, b * 60, Math.cos(a) * 100];
});

export function ExploreScreen({ droid }) {
  let room = 'Cockpit', follow = true, stopMotion = null, startYaw = null, left = false;
  let motion = { yaw: 0, pitch: 0 }, drag = { yaw: 0, pitch: 0 }, dome = 0, shown = null, frame = 0;
  const view = sharpCanvas({ class: 'holo', role: 'img', 'aria-label': 'Inside of a starship' });
  const card = h('div', { class: 'fact', role: 'status' });
  const show = (s) => {
    shown = s;
    card.replaceChildren(...(s ? [h('strong', {}, s.title), h('p', {}, s.fact)] : [note('Tap a glowing marker to learn about it.')]));
  };
  show(null);

  const camera = () => {
    const yaw = motion.yaw + drag.yaw, pitch = clamp(motion.pitch + drag.pitch, -1.3, 1.3);
    const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
    return ([x, y, z]) => {
      const right = x * cy - z * sy, ahead = x * sy + z * cy;
      return [right, y * cp - ahead * sp, ahead * cp + y * sp];
    };
  };
  const NEAR = 0.1;
  const project = ([x, y, z], w, height) => { const f = Math.max(w, height) * 0.62; return [w / 2 + (x / z) * f, height / 2 - (y / z) * f]; };
  const clip = (a, b) => { const t = (NEAR - a[2]) / (b[2] - a[2]); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]; };

  const paint = (ms) => {
    if (left) return;
    frame = requestAnimationFrame(paint);
    const t = ms / 1000, see = camera(), { shapes, spots, stars } = ROOMS[room];
    view.draw((g, w, height) => {
      g.fillStyle = '#050b16';
      g.fillRect(0, 0, w, height);
      if (stars) {
        g.fillStyle = '#cfe6ff';
        for (const s of STARS) { const p = see(s); if (p[2] > NEAR) g.fillRect(...project(p, w, height), 1.6, 1.6); }
      }
      g.lineJoin = 'round';
      for (const [style, lines] of shapes(t)) {
        g.beginPath();
        for (const line of lines) {
          for (let i = 1, a = see(line[0]); i < line.length; i++) {
            const b = see(line[i]);
            if (a[2] > NEAR || b[2] > NEAR) {
              g.moveTo(...project(a[2] > NEAR ? a : clip(a, b), w, height));
              g.lineTo(...project(b[2] > NEAR ? b : clip(a, b), w, height));
            }
            a = b;
          }
        }
        g.strokeStyle = style;
        g.globalAlpha = 0.22; g.lineWidth = 5; g.stroke(); // glow
        g.globalAlpha = 1; g.lineWidth = 1.4; g.stroke();
      }
      for (const s of spots) {
        const p = see(s.at);
        if (p[2] <= NEAR) continue;
        const [x, y] = project(p, w, height), r = 9 + Math.sin(t * 3) * 2;
        g.fillStyle = s === shown ? '#fff' : GREEN;
        g.beginPath(); g.arc(x, y, r * 0.5, 0, TAU); g.fill();
        g.strokeStyle = g.fillStyle; g.lineWidth = 2;
        g.beginPath(); g.arc(x, y, r * 1.5, 0, TAU); g.stroke();
        g.font = '600 13px system-ui'; g.textAlign = 'center';
        g.fillText(s.title, x, y - r * 1.5 - 7);
      }
    });
    const facing = Math.round(turnBetween(0, ((motion.yaw + drag.yaw) * 180) / Math.PI) / 5) * 5;
    if (facing !== dome) {
      dome = facing;
      if (follow && !droid.activity) droid.turnDome(dome);
    }
  };

  let from = null, moved = 0, last = [0, 0];
  track(view.el, {
    start: (x, y) => { from = { x, y, ...drag }; moved = 0; },
    move: (x, y) => {
      last = [x, y];
      moved = Math.max(moved, Math.hypot(x - from.x, y - from.y));
      if (moved > 6) drag = { yaw: from.yaw - (x - from.x) * 0.005, pitch: clamp(from.pitch + (y - from.y) * 0.005, -1.3, 1.3) };
    },
    end: () => {
      if (moved > 6) return;
      const see = camera(), { clientWidth: w, clientHeight: height } = view.el;
      const near = ROOMS[room].spots.map((s) => [s, see(s.at)]).filter(([, p]) => p[2] > NEAR)
        .map(([s, p]) => { const [x, y] = project(p, w, height); return [s, Math.hypot(x - last[0], y - last[1])]; }).sort((a, b) => a[1] - b[1])[0];
      show(near?.[1] < 50 ? near[0] : null);
      if (shown) droid.play(randomSound('Chatty'));
    },
  });

  const move = button('Look by moving the phone', async () => {
    if (stopMotion) { stopMotion(); stopMotion = null; }
    else if (await allowMotion()) {
      if (left) return;
      startYaw = null;
      stopMotion = watchMotion((angles) => {
        const { yaw, pitch, steady } = lookDirection(angles);
        if (steady) { startYaw ??= yaw; motion = { yaw: yaw - startYaw, pitch }; } else motion = { ...motion, pitch };
      });
      drag = { yaw: 0, pitch: 0 };
    } else setText(move, 'Motion sensing is not available');
    move.setAttribute('aria-pressed', Boolean(stopMotion));
  }, { 'aria-pressed': false });

  frame = requestAnimationFrame(paint);
  return {
    title: 'Explore a starship',
    el: h('div', { class: 'screen explore' }, view.el, h('div', { class: 'stack' }, card,
      choices('Room', Object.keys(ROOMS).map((r) => [r, r]), room, (r) => { room = r; show(null); }),
      h('div', { class: 'row' }, move), toggle('Dome follows me', follow, (v) => { follow = v; }), note('Or drag the picture to look around.'))),
    leave() { left = true; cancelAnimationFrame(frame); stopMotion?.(); if (follow && !droid.activity) droid.turnDome(0); },
  };
}
