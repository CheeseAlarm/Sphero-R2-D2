import { button, choices, color, h, note, noticeLine, panel, setText, sharpCanvas, slider, toggle, track } from './dom.js';
import { PatrolActivity, RouteActivity, straightRoute } from '../core/activities.js';
import { add, clamp, pathLength, point, simplify } from '../core/geometry.js';
import { newId } from '../store.js';

const MODES = [
  ['route', 'Draw and drive', 'Draw a route and the droid follows it', '✏️'],
  ['straight', 'Straight line', 'Drive an exact distance, and back', '📏'],
  ['patrol', 'Patrol', 'The droid wanders on its own', '🧭'],
  ['watch', 'Watch with me', 'The droid reacts to a film', '🍿'],
  ['talk', 'Talk', 'Give orders or have a chat', '💬'],
  ['explore', 'Explore a starship', 'Look around and the dome turns with you', '🚀'],
];

export const ModesScreen = () => ({
  title: 'Modes',
  el: h('div', { class: 'screen modes' }, MODES.map(([id, title, detail, icon]) =>
    h('a', { href: `#modes/${id}`, class: 'panel mode' }, h('span', { class: 'icon', 'aria-hidden': 'true' }, icon), h('span', {}, h('strong', {}, title), h('small', {}, detail))))),
});

const percent = (v) => `${Math.round(v * 100)}%`;
const speedSlider = (value, oninput) => slider({ label: 'Speed', value, min: 0.15, max: 1, step: 0.05, format: percent, oninput });

export function RouteScreen({ droid, prefs, savePrefs, store }) {
  let points = [], speed = 0.35, loops = false, drawing = false, dirty = true;
  const running = () => (droid.activity instanceof RouteActivity ? droid.activity : null);
  const map = sharpCanvas({ class: 'map', role: 'img', 'aria-label': 'Map to draw a route on' });
  const scale = () => map.el.clientWidth / prefs.mapWidth;
  const toFloor = (x, y) => point((clamp(x, 0, map.el.clientWidth) - map.el.clientWidth / 2) / scale(), (map.el.clientHeight - clamp(y, 0, map.el.clientHeight)) / scale());

  const paint = () => map.draw((g, w, height) => {
    const s = scale(), at = (p) => [w / 2 + p.x * s, height - p.y * s];
    g.strokeStyle = color('--line');
    g.lineWidth = 1;
    g.beginPath();
    for (let x = (w / 2) % (s / 2); x < w; x += s / 2) { g.moveTo(x, 0); g.lineTo(x, height); }
    for (let y = height; y > 0; y -= s / 2) { g.moveTo(0, y); g.lineTo(w, y); }
    g.stroke();
    const line = (list, style, width) => {
      g.strokeStyle = style; g.lineWidth = width; g.lineJoin = g.lineCap = 'round';
      g.beginPath();
      list.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
      g.stroke();
    };
    const dot = (p, r, style) => { g.fillStyle = style; g.beginPath(); g.arc(...at(p), r, 0, 7); g.fill(); };
    if (!points.length) {
      g.fillStyle = color('--muted'); g.font = '16px system-ui'; g.textAlign = 'center';
      g.fillText('Draw a route here', w / 2, height / 2);
      return;
    }
    const active = running();
    line(points, color('--blue'), 5);
    dot(points.at(-1), 7, color('--blue'));
    if (active) line(active.trail.map((p) => add(p, points[0])), color('--ink'), 2);
    dot(active ? add(active.position, points[0]) : points[0], 9, color('--ink'));
  });

  track(map.el, {
    start: () => { if (!running()) { drawing = true; points = []; } },
    move: (x, y) => { if (drawing) { points.push(toFloor(x, y)); paint(); } },
    end: () => {
      if (!drawing) return;
      drawing = false;
      points = simplify(points, 0.03);
      if (pathLength(points) < 0.1) points = [];
      dirty = true;
    },
  });

  const name = h('input', { type: 'text', placeholder: 'Name this route', 'aria-label': 'Route name', maxlength: 60 });
  const save = button('Save', () => {
    store.put('routes', { id: newId(), name: name.value.trim() || `Route ${store.data.routes.length + 1}`, points });
    name.value = '';
    showSaved();
  });
  const saved = h('div', { class: 'stack' });
  const showSaved = () => saved.replaceChildren(...(store.data.routes.length ? store.data.routes.map((r) => h('div', { class: 'row item' },
    button(`${r.name} (${pathLength(r.points).toFixed(1)} m)`, () => {
      if (running()) return;
      points = r.points;
      const reach = Math.max(...points.map((p) => Math.max(Math.abs(p.x) * 2, (Math.abs(p.y) * map.el.clientWidth) / map.el.clientHeight)));
      prefs.mapWidth = clamp(Math.max(prefs.mapWidth, Math.ceil(reach * 2) / 2), 1, 8);
      width.show(prefs.mapWidth);
      dirty = true;
      map.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, { class: 'grow' }), button('Delete', () => { store.remove('routes', r.id); showSaved(); }))) : [note('No saved routes yet.')]));
  showSaved();

  const width = slider({ label: 'Map width', value: prefs.mapWidth, min: 1, max: 8, step: 0.5, format: (v) => `${v} m`, oninput: (v) => { prefs.mapWidth = v; savePrefs(); dirty = true; } });
  const go = button('Drive it', () => droid.start(new RouteActivity({ name: 'Draw and drive', points }, { speed, loops, useSensors: droid.settings.useSensors })), { class: 'primary grow' });
  const clear = button('Clear', () => { points = []; dirty = true; });
  const notice = noticeLine(droid);
  const resized = new ResizeObserver(() => { dirty = true; });
  resized.observe(map.el);

  return {
    title: 'Draw and drive',
    el: h('div', { class: 'screen split' },
      h('div', { class: 'stack' }, map.el, note('Start drawing where the droid stands. Up is the direction it was aimed. Each square is half a metre.')),
      h('div', { class: 'stack' },
        h('div', { class: 'row' }, go, clear), notice.el,
        panel(null, width, speedSlider(speed, (v) => { speed = v; }), toggle('Repeat until stopped', loops, (v) => { loops = v; })),
        panel('Saved routes', h('div', { class: 'row' }, name, save), saved))),
    update() {
      const busy = Boolean(running());
      go.disabled = busy || points.length < 2;
      clear.disabled = busy || !points.length;
      save.disabled = points.length < 2;
      notice.update();
      if (busy || dirty) paint();
      dirty = busy; // one more frame after a run ends
    },
    leave: () => resized.disconnect(),
  };
}

export function StraightScreen({ droid }) {
  let distance = 1, heading = 0, andBack = true, speed = 0.35;
  const go = button('Start', () => droid.start(new RouteActivity(straightRoute(distance, heading, andBack), { speed, useSensors: droid.settings.useSensors })), { class: 'primary big' });
  const notice = noticeLine(droid);
  return {
    title: 'Straight line',
    el: h('div', { class: 'screen narrow stack' },
      panel(null,
        slider({ label: 'Distance', value: distance, min: 0.2, max: 10, step: 0.1, format: (v) => `${v.toFixed(1)} m`, oninput: (v) => { distance = v; } }),
        choices('Direction', [[0, 'Forward'], [90, 'Right'], [180, 'Back'], [270, 'Left']], heading, (v) => { heading = v; }),
        speedSlider(speed, (v) => { speed = v; }),
        toggle('Come back to the start', andBack, (v) => { andBack = v; })),
      go, notice.el),
    update() { go.disabled = Boolean(droid.activity); notice.update(); },
  };
}

export function PatrolScreen({ droid }) {
  let speed = 0.35, minutes = 5, chatty = true;
  const go = button('Start patrol', () => {
    if (droid.activity instanceof PatrolActivity) return droid.stop();
    droid.resetTrip();
    droid.start(new PatrolActivity({ speed, minutes: minutes || null, chatty }));
  }, { class: 'primary big' });
  const notice = noticeLine(droid);
  const readings = ['Bumps', 'Distance', 'Fastest', 'Hardest bump'].map((title) => { const dd = h('dd', {}, '0'); return [h('div', {}, h('dt', {}, title), dd), dd]; });
  let bumps = 0;
  return {
    title: 'Patrol',
    el: h('div', { class: 'screen narrow stack' },
      panel(null,
        speedSlider(speed, (v) => { speed = v; }),
        choices('Duration', [[1, '1 min'], [5, '5 min'], [15, '15 min'], [0, 'No limit']], minutes, (v) => { minutes = v; }),
        toggle('Sounds and performances', chatty, (v) => { chatty = v; }),
        note('The droid turns around when it bumps into something. It can’t see stairs or edges, so block those first.')),
      go, notice.el,
      panel('This trip', h('dl', { class: 'readings' }, readings.map(([el]) => el)))),
    update() {
      const patrol = droid.activity instanceof PatrolActivity ? droid.activity : null;
      if (patrol) bumps = patrol.bumps;
      setText(go, patrol ? 'End patrol' : 'Start patrol');
      [bumps, `${droid.distance.toFixed(1)} m`, `${droid.topSpeed.toFixed(1)} m/s`, `${droid.peakAcceleration.toFixed(1)} g`].forEach((v, i) => setText(readings[i][1], v));
      notice.update();
    },
  };
}
