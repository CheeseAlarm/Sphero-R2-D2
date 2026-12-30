import { button, h, note, setText, slider, toggle, track } from './dom.js';
import { allowMotion, screenGravity, watchMotion } from './sensors.js';
import { emoteNamed } from '../core/catalog.js';
import { BIPOD, DOME_MAX, DOME_MIN, TRIPOD } from '../core/commands.js';
import { clamp, headingOf, length, normalize, point, stickToDrive } from '../core/geometry.js';

const QUICK = [21, 16, 12, 47, 48, 15, 8, 14];
const KEYS = { ArrowUp: [0, 1], KeyW: [0, 1], ArrowDown: [0, -1], KeyS: [0, -1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };

export const emoteButton = (emote, onclick) => button([h('span', { class: 'icon', 'aria-hidden': 'true' }, emote.icon), emote.title], () => onclick(emote.id), { class: 'tile' });

export function DriveScreen({ droid, prefs, savePrefs, set }) {
  const drive = (x, y) => {
    const { speed, heading } = stickToDrive(x, y);
    droid.drive(speed, heading);
  };

  // Stick
  const knob = h('div', { class: 'knob' });
  const hint = h('span', { class: 'hint' });
  const pad = h('div', { class: 'pad', role: 'application', 'aria-label': 'Driving stick. Drag to drive, or use the arrow keys.' }, h('span', { class: 'north', 'aria-hidden': 'true' }, '▲'), hint, knob);
  const showKnob = (x, y) => { knob.style.transform = `translate(${x * 100}%, ${-y * 100}%)`; };
  const release = () => { pad.classList.remove('held'); showKnob(0, 0); droid.drive(0); };

  // Tilt: hold the pad and lean the phone. The way it was held at the start counts as level.
  let stopTilt = null, held = false;
  const tiltStart = async () => {
    held = true;
    if (!(await allowMotion())) { setText(hint, 'Motion sensing is not allowed or not available here.'); return; }
    if (!held) return; // let go while the permission question was open
    let level = null;
    stopTilt?.();
    stopTilt = watchMotion((angles) => {
      const g = screenGravity(angles);
      level ??= g;
      // Full stick at roughly 30 degrees.
      const x = clamp((g.x - level.x) * 2, -1, 1), y = clamp((g.y - level.y) * 2, -1, 1);
      showKnob(x, y);
      drive(x, y);
    });
  };
  const tiltEnd = () => { held = false; stopTilt?.(); stopTilt = null; release(); };

  track(pad, {
    start: () => { pad.classList.add('held'); if (prefs.tilt) tiltStart(); },
    move: (px, py) => {
      if (prefs.tilt) return;
      const half = pad.offsetWidth / 2, reach = half - knob.offsetWidth / 2;
      let x = (px - half) / reach, y = (half - py) / reach;
      const over = Math.max(1, Math.hypot(x, y));
      x /= over; y /= over;
      knob.style.transform = `translate(${x * reach}px, ${-y * reach}px)`;
      drive(x, y);
    },
    end: () => (prefs.tilt ? tiltEnd() : release()),
  });

  // Keyboard, for computers
  const down = new Set();
  const keys = (e) => {
    if (e.target.closest?.('input, textarea, select, dialog') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'Space' && e.type === 'keydown' && !e.target.closest?.('button')) { e.preventDefault(); return droid.stop(); }
    if (!KEYS[e.code]) return;
    e.preventDefault();
    if (e.type === 'keydown') down.add(e.code); else down.delete(e.code);
    const [x, y] = [...down].reduce(([a, b], k) => [a + KEYS[k][0], b + KEYS[k][1]], [0, 0]);
    const size = Math.hypot(x, y) || 1;
    showKnob(x / size, y / size);
    drive(x / size, y / size);
  };
  const letGo = () => { if (down.size) { down.clear(); release(); } };
  window.addEventListener('keydown', keys);
  window.addEventListener('keyup', keys);
  window.addEventListener('blur', letGo);

  // Side controls
  const boost = button('Boost', null, { class: 'boost' });
  track(boost, { start: () => { droid.boosting = true; }, end: () => { droid.boosting = false; } });
  const tilt = button('Tilt', () => { prefs.tilt = !prefs.tilt; savePrefs(); showTilt(); }, { 'aria-pressed': prefs.tilt });
  const showTilt = () => {
    tilt.setAttribute('aria-pressed', prefs.tilt);
    setText(hint, prefs.tilt ? 'Hold here and tilt to drive' : '');
  };
  showTilt();

  const aim = AimDialog(droid);
  const dome = slider({ label: 'Dome', value: 0, min: DOME_MIN, max: DOME_MAX, step: 1, format: (v) => `${v}°`, oninput: (v) => droid.turnDome(v) });
  const stances = [[TRIPOD, 'Three legs'], [BIPOD, 'Two legs']].map(([stance, label]) => [stance, button(label, () => droid.setStance(stance))]);
  const waddle = button('Waddle', () => droid.setWaddle(!droid.waddling));
  const limit = slider({ label: 'Top speed', value: droid.settings.speedLimit, min: 0.1, max: 1, step: 0.05, format: (v) => `${Math.round(v * 100)}%`, oninput: (v) => set('speedLimit', v) });
  const speed = h('dd'), distance = h('dd'), top = h('dd');

  return {
    title: 'Drive',
    el: h('div', { class: `screen drive${prefs.leftHanded ? ' left' : ''}` },
      h('div', { class: 'tiles four quick' }, QUICK.map((id) => emoteButton(emoteNamed(id), (e) => droid.perform(e)))),
      h('div', { class: 'cockpit' }, pad, h('div', { class: 'side' }, button('Aim', aim.open), boost, tilt)),
      h('div', { class: 'body-controls' },
        h('div', { class: 'row' }, dome, button('Center', () => droid.turnDome(0))),
        limit,
        h('div', { class: 'row' }, stances.map(([, b]) => b), waddle),
        h('dl', { class: 'readings' }, [['Speed', speed], ['Distance', distance], ['Fastest', top]].map(([t, dd]) => h('div', {}, h('dt', {}, t), dd)), button('Reset', () => droid.resetTrip()))),
      aim.el),
    update() {
      dome.show(Math.round(droid.domeAngle));
      limit.show(droid.settings.speedLimit);
      boost.setAttribute('aria-pressed', droid.boosting);
      waddle.setAttribute('aria-pressed', droid.waddling);
      for (const [stance, b] of stances) b.setAttribute('aria-pressed', droid.stance === stance);
      setText(speed, `${length(droid.telemetry.velocity).toFixed(1)} m/s`);
      setText(distance, `${droid.distance.toFixed(1)} m`);
      setText(top, `${droid.topSpeed.toFixed(1)} m/s`);
    },
    leave() {
      window.removeEventListener('keydown', keys);
      window.removeEventListener('keyup', keys);
      window.removeEventListener('blur', letGo);
      held = false;
      stopTilt?.();
      droid.boosting = false;
      droid.drive(0); // hand driving ends with the screen, activities carry on
      droid.endAiming();
    },
  };
}

function AimDialog(droid) {
  let angle = 0;
  const handle = h('div', { class: 'aim-handle' });
  const ring = h('div', { class: 'aim-ring', role: 'slider', tabindex: 0, 'aria-label': 'Direction', 'aria-valuemin': 0, 'aria-valuemax': 359 }, handle, h('img', { src: 'icon.svg', alt: '', draggable: 'false' }));
  const turn = (degrees) => {
    angle = Math.round(normalize(degrees));
    handle.style.transform = `rotate(${angle}deg)`;
    ring.setAttribute('aria-valuenow', angle);
    droid.aim(angle);
  };
  track(ring, { move: (x, y) => { const half = ring.offsetWidth / 2; turn(headingOf(point(x - half, half - y))); } });
  ring.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key];
    if (step) { e.preventDefault(); turn(angle + step); }
  });
  const el = h('dialog', { class: 'sheet', onclose: () => droid.endAiming() },
    h('h2', {}, 'Aim the droid'),
    h('p', {}, 'Turn the ring until the blue light on the droid’s back faces you. Up on the stick then drives it away from you.'),
    ring,
    button('Done', () => el.close(), { class: 'primary big' }));
  return { el, open: () => { droid.beginAiming(); turn(0); el.showModal(); } };
}
