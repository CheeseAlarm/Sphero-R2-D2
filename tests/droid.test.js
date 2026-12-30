// Runs the whole controller against the simulated droid on a fake clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Droid } from '../src/core/droid.js';
import { SimulatedDroid } from '../src/core/simulator.js';
import { PatrolActivity, RouteActivity, RoutineActivity, WatchActivity, straightRoute } from '../src/core/activities.js';
import { carryOut, parseOrder } from '../src/core/language.js';
import { length, point, subtract, turnBetween } from '../src/core/geometry.js';

const near = (a, b, d) => assert.ok(Math.abs(a - b) <= d, `${a} is not within ${d} of ${b}`);

function connect(settings) {
  const droid = new Droid(settings), sim = new SimulatedDroid();
  let now = 0;
  const run = (seconds, until = () => false) => {
    for (const end = now + seconds; now < end && !until(); ) {
      now += 0.02;
      sim.advance(now);
      droid.tick(now);
    }
  };
  const sent = (device, command) => sim.received.filter((p) => p.device === device && p.command === command);
  droid.attach(sim, 'D2-TEST', 'R2-D2');
  run(3);
  return { droid, sim, run, drives: () => sent(0x16, 7).map((p) => p.data), sent, idle: () => !droid.activity };
}

test('connecting reads the status and moves nothing', () => {
  const { droid, sim, drives } = connect();
  assert.equal(sim.asleep, false);
  assert.equal(droid.firmware, '7.0.1');
  assert.equal(droid.volts, 3.58);
  assert.equal(droid.power, 'On battery');
  assert.equal(droid.stance, 'bipod');
  assert.equal(drives().length, 0);
});

test('driving waits for three legs, and releasing the stick stops', () => {
  const { droid, sim, run, drives } = connect({ speedLimit: 0.5 });
  droid.drive(1, 90);
  run(0.8);
  assert.equal(drives().filter(([speed]) => speed).length, 0);
  run(1.5);
  assert.deepEqual(drives().at(-1), [128, 0, 90, 0]);
  assert.ok(sim.position.x > 0.2 && droid.distance > 0.2);
  droid.drive(0);
  run(0.3);
  assert.deepEqual(drives().at(-1), [0, 0, 90, 0]);
  const rest = sim.position, count = drives().length;
  run(5);
  assert.deepEqual(sim.position, rest);
  assert.equal(drives().length, count); // silent when idle
});

test('boost lifts the limit until stopped', () => {
  const { droid, run, drives } = connect({ speedLimit: 0.2 });
  droid.boosting = true;
  droid.drive(1, 0);
  run(2);
  assert.equal(drives().at(-1)[0], 255);
  droid.stop();
  assert.equal(droid.boosting, false);
});

test('stop gets through even when messages are lost', () => {
  const { droid, sim, run, drives } = connect();
  droid.drive(1, 0);
  run(1.6);
  assert.ok(length(sim.velocity) > 0);
  sim.dropNext = 2;
  droid.stop();
  run(1.6);
  assert.equal(drives().at(-1)[0], 0);
  assert.equal(length(sim.velocity), 0);
});

test('aiming makes the current direction zero', () => {
  const { droid, sim, run } = connect();
  droid.beginAiming();
  run(1.5);
  droid.aim(120);
  run(1);
  near(sim.facing, 120, 1);
  droid.endAiming();
  run(1);
  assert.equal(sim.facing, 0);
  droid.drive(1, 0);
  run(1);
  assert.ok(sim.position.y > 0.2);
});

for (const useSensors of [true, false]) {
  test(`a route reaches every corner ${useSensors ? 'by sensor' : 'by timing'}`, () => {
    const { droid, sim, run, idle } = connect();
    const points = [point(5, 5), point(5, 6), point(6, 6), point(6, 5), point(5, 5)];
    const activity = new RouteActivity({ name: 'Square', points }, { speed: 0.4, useSensors });
    droid.start(activity);
    run(60, idle);
    assert.equal(droid.notice, 'Route complete');
    near(length(sim.position), 0, useSensors ? 0.12 : 0.35);
    for (const corner of [point(0, 1), point(1, 1), point(1, 0)]) near(Math.min(...activity.trail.map((p) => length(subtract(p, corner)))), 0, 0.12);
  });
}

test('a route that starts away from heading 0 turns first, even when already on three legs', () => {
  const { droid, sim, run, idle } = connect();
  droid.setStance('tripod');
  run(2);
  droid.start(new RouteActivity(straightRoute(1, 180, false), { speed: 0.4 }));
  run(20, idle);
  assert.equal(droid.notice, 'Route complete');
  near(sim.position.x, 0, 0.1);
  near(sim.position.y, -1, 0.12);
});

test('a route gives up at a wall', () => {
  const { droid, sim, run, drives, idle } = connect();
  sim.room = 0.5;
  droid.start(new RouteActivity(straightRoute(2, 0, false), { speed: 0.4 }));
  run(30, idle);
  assert.equal(droid.notice, 'Stopped: something is in the way');
  run(1);
  assert.equal(drives().at(-1)[0], 0);
});

test('patrol turns away from walls and ends on time', () => {
  const { droid, run, idle } = connect();
  const patrol = new PatrolActivity({ speed: 0.4, minutes: 2 });
  droid.start(patrol);
  run(150, idle);
  assert.equal(droid.notice, 'Patrol complete');
  assert.ok(patrol.bumps > 2, `bumps ${patrol.bumps}`);
  assert.ok(droid.distance > 5, `distance ${droid.distance}`);
});

test('touching the stick ends an activity, an idle stick does not', () => {
  const { droid, run } = connect();
  droid.start(new PatrolActivity({ speed: 0.4 }));
  run(3);
  droid.drive(0);
  assert.ok(droid.activity && droid.speed > 0);
  droid.drive(0.5, 10);
  assert.equal(droid.activity, null);
});

test('a routine runs every kind of step in order', () => {
  const { droid, sim, run, idle } = connect();
  const steps = [{ type: 'stance', stance: 'tripod' }, { type: 'sound', id: 2813 }, { type: 'dome', degrees: 45 }, { type: 'drive', speed: 30, heading: 0, seconds: 1 },
    { type: 'spin', degrees: -90, seconds: 0.5 }, { type: 'emote', id: 12 }, { type: 'waddle', seconds: 1 }, { type: 'lights', logic: 9 }, { type: 'wait', seconds: 0.5 }];
  const from = sim.received.length;
  droid.start(new RoutineActivity({ name: 'All', steps }));
  run(30, idle);
  assert.equal(droid.notice, 'Routine complete');
  near(sim.facing, 270, 2);
  run(1);
  let rest = sim.received.slice(from).map((p) => `${p.device.toString(16)}/${p.command}`);
  for (const item of ['17/13', '1a/7', '17/15', '16/7', '17/5', '17/13', '1a/14']) {
    assert.ok(rest.includes(item), `missing ${item}`);
    rest = rest.slice(rest.indexOf(item) + 1);
  }
});

test('no drive message interrupts a performance', () => {
  const { droid, sim, run } = connect();
  droid.drive(1, 0);
  run(2);
  droid.perform(12);
  run(0.5);
  const i = sim.received.findLastIndex((p) => p.device === 0x17 && p.command === 5);
  assert.ok(i > 0);
  run(1.5);
  assert.equal(sim.received.slice(i + 1).filter((p) => p.device === 0x16).length, 0);
  run(2);
  assert.equal(droid.performing, false);
});

test('spoken driving orders are relative to where the droid faces', () => {
  const { droid, sim, run, idle } = connect();
  carryOut(droid, parseOrder('go right'));
  run(10, idle);
  assert.ok(sim.position.x > 0.2);
  assert.equal(droid.heading, 90);
  carryOut(droid, parseOrder('turn left'));
  run(10, idle);
  assert.equal(droid.heading, 0);
  run(0.5);
  near(turnBetween(0, sim.facing), 0, 2);
});

test('a film plays its cues once and remembers new ones', () => {
  const { droid, run, sent } = connect();
  const watch = new WatchActivity([{ time: 2, emote: 40 }, { time: 6, emote: 47 }]);
  droid.start(watch);
  watch.play();
  run(4);
  watch.react(50, true);
  run(4);
  assert.deepEqual(sent(0x17, 5).map((p) => p.data[1]), [40, 50, 47]);
  assert.deepEqual(watch.cues.map((c) => c.emote), [40, 50, 47]);
  watch.pause();
  const { time } = watch;
  run(1);
  assert.equal(watch.time, time);
});

test('disconnecting clears everything', () => {
  const { droid, sim, run } = connect();
  droid.start(new PatrolActivity({ speed: 0.4 }));
  run(3);
  droid.detach();
  assert.equal(droid.activity, null);
  const count = sim.received.length;
  droid.drive(1, 0);
  run(1);
  assert.equal(sim.received.length, count);
});
