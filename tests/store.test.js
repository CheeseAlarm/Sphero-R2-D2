import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, readBackup } from '../src/store.js';
import { EXAMPLE_ROUTINES, STEP_TYPES } from '../src/core/activities.js';
import { lookDirection, screenGravity } from '../src/ui/sensors.js';

test('the store keeps, replaces and removes items, and survives damaged data', () => {
  const saved = new Map();
  globalThis.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  const defaults = { routes: [], prefs: { a: 1, b: 2 } };
  const store = new Store(defaults);
  store.put('routes', { id: 'x', name: 'One' });
  store.put('routes', { id: 'x', name: 'Two' });
  store.data.prefs.a = 5;
  store.save('prefs');
  assert.deepEqual(new Store(defaults).data, { routes: [{ id: 'x', name: 'Two' }], prefs: { a: 5, b: 2 } });
  store.remove('routes', 'x');
  saved.set('astro-remote:prefs', '{broken');
  assert.deepEqual(new Store(defaults).data, defaults);
  localStorage.setItem = () => { throw new Error('Full'); };
  store.save('prefs');
  assert.equal(store.problem, 'Full');
});

test('backups are checked before import', () => {
  const good = { app: 'astro-remote', routes: [{ id: 'r', name: 'R', points: [{ x: 0, y: 1 }] }], routines: EXAMPLE_ROUTINES, films: [{ id: 'f', name: 'F', cues: [{ time: 1, emote: 40 }] }] };
  assert.equal(readBackup(JSON.stringify(good), STEP_TYPES).routines.length, 2);
  const bad = [{}, null, { app: 'astro-remote', routines: [{ id: 'a', name: 'b', steps: [{ type: 'toString' }] }] }, { app: 'astro-remote', routes: [{ id: 'a', name: 'b', points: [{ x: 'no' }] }] },
    { app: 'astro-remote', routines: [{ id: 'a', name: 'b', steps: [{ type: 'drive', speed: 900, heading: 0, seconds: 1 }] }] }];
  for (const b of bad) assert.throws(() => readBackup(JSON.stringify(b), STEP_TYPES), JSON.stringify(b));
});

test('phone angles', () => {
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
  const q = Math.PI / 2;
  // Upright phone, back facing north, then turned to face east.
  close(lookDirection({ alpha: 0, beta: q, gamma: 0 }).yaw, 0);
  close(lookDirection({ alpha: -q, beta: q, gamma: 0 }).yaw, q);
  close(lookDirection({ alpha: 0, beta: q + 0.3, gamma: 0 }).pitch, 0.3); // leaned back, the camera looks up
  // Right edge down leans right. Top edge down (away from the user) leans forward.
  assert.ok(screenGravity({ beta: 0, gamma: 0.3 }, 0).x > 0.2);
  assert.ok(screenGravity({ beta: -0.3, gamma: 0 }, 0).y > 0.2);
  // Turned a quarter counterclockwise (angle 90), the phone's top edge is on the left, so its bottom edge down leans right.
  assert.ok(screenGravity({ beta: 0.3, gamma: 0 }, 90).x > 0.2);
});
