// Runs the Bluetooth connection against a fake browser API with the simulated droid behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Bluetooth } from '../src/bluetooth.js';
import { Droid } from '../src/core/droid.js';
import { SimulatedDroid } from '../src/core/simulator.js';

function fakeDevice(sim, { silent = false, refuse = 0, sleepy = 0 } = {}) {
  const device = new EventTarget(), log = [];
  let busy = false, unlocked = false;
  const operation = async (name, action = () => {}) => {
    if (busy) throw new Error('GATT operation already in progress.');
    busy = true;
    await new Promise((r) => setTimeout(r, 1));
    busy = false;
    log.push(name);
    return action();
  };
  const api = Object.assign(new EventTarget(), {
    properties: { write: true },
    startNotifications: () => operation('listen', () => {
      sim.onReceive = (bytes) => {
        api.value = new DataView(Uint8Array.from(bytes).buffer);
        api.dispatchEvent(new Event('characteristicvaluechanged'));
      };
    }),
    writeValueWithResponse: (bytes) => operation(`write ${bytes.length}`, () => { if (unlocked && !silent && sleepy-- <= 0) sim.write(bytes); }),
  });
  const unlock = { properties: { write: true }, writeValueWithResponse: (bytes) => operation('unlock', () => { unlocked = new TextDecoder().decode(bytes) === 'usetheforce...band'; }) };
  const handle = { startNotifications: () => operation('handle') };
  device.name = 'D2-1234';
  device.gatt = {
    connected: false,
    connect: async () => { log.push('connect'); if (refuse-- > 0) throw new Error('Connection attempt failed.'); device.gatt.connected = true; return device.gatt; },
    disconnect: () => { if (device.gatt.connected) { device.gatt.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); } },
    getPrimaryService: async () => ({ getCharacteristic: async (c) => ({ '00020002': handle, '00020005': unlock, '00010002': api })[c.slice(0, 8)] }),
  };
  return { device, log };
}

const offer = (requestDevice) => Object.defineProperty(globalThis, 'navigator', { value: { bluetooth: { requestDevice } }, configurable: true });

function start(sim) {
  const bluetooth = new Bluetooth(), droid = new Droid();
  bluetooth.onReady = (link, name, model) => droid.attach(link, name, model);
  bluetooth.onLost = () => droid.detach();
  const began = performance.now();
  const timer = setInterval(() => {
    const now = (performance.now() - began) / 1000;
    sim.advance(now);
    droid.tick(now);
  }, 10);
  const until = async (check, ms = 5000) => {
    for (const end = performance.now() + ms; !check(); ) {
      if (performance.now() > end) throw new Error(`Timed out: ${check}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  return { bluetooth, droid, until, finish: () => { clearInterval(timer); bluetooth.disconnect(); } };
}

test('connects, talks one write at a time, reconnects after a dropout, and lets go', async (t) => {
  const sim = new SimulatedDroid(), { device, log } = fakeDevice(sim);
  let asked;
  offer(async (options) => { asked = options; return device; });
  const { bluetooth, droid, until, finish } = start(sim);
  t.after(finish);

  await bluetooth.choose();
  assert.deepEqual(asked.filters, [{ namePrefix: 'D2-' }, { namePrefix: 'Q5-' }]);
  assert.equal(bluetooth.state, 'connected');
  assert.deepEqual(log.slice(0, 4), ['connect', 'handle', 'unlock', 'listen']);
  await until(() => droid.firmware === '7.0.1' && droid.volts && Number.isFinite(droid.telemetry.receivedAt));
  assert.equal(droid.model, 'R2-D2');

  droid.perform(12);
  await until(() => sim.received.some((p) => p.device === 0x17 && p.command === 5));

  device.gatt.disconnect(); // out of range
  assert.equal(bluetooth.state, 'reconnecting');
  assert.equal(droid.connected, false);
  await until(() => bluetooth.state === 'connected' && droid.firmware);

  bluetooth.disconnect();
  assert.equal(bluetooth.state, 'idle');
  assert.equal(droid.connected, false);
  assert.equal(device.gatt.connected, false);
});

test('closing the list of droids is not an error, other failures are explained', async () => {
  const bluetooth = new Bluetooth();
  offer(async () => { throw Object.assign(new Error('User cancelled'), { name: 'NotFoundError' }); });
  await bluetooth.choose();
  assert.equal(bluetooth.problem, null);
  assert.equal(bluetooth.nothingChosen, true);
  offer(async () => { throw Object.assign(new Error('Bluetooth adapter not available.'), { name: 'SomethingError' }); });
  await bluetooth.choose();
  assert.match(bluetooth.problem, /^Bluetooth adapter not available/);
  offer(async () => { throw Object.assign(new Error('Bluetooth adapter not available.'), { name: 'NotFoundError' }); });
  await bluetooth.choose();
  assert.match(bluetooth.problem, /adapter not available/);
  assert.equal(bluetooth.nothingChosen, false);
  bluetooth.limits.pause = 5;
  const { device } = fakeDevice(new SimulatedDroid());
  device.gatt.connect = async () => { throw new Error('Out of range'); };
  offer(async () => device);
  await bluetooth.choose();
  assert.equal(bluetooth.state, 'idle');
  assert.match(bluetooth.problem, /one device at a time.*Out of range/);
});

test('a droid that refuses twice and sleeps through the first commands still connects', async (t) => {
  const sim = new SimulatedDroid(), { device, log } = fakeDevice(sim, { refuse: 2, sleepy: 3 });
  offer(async () => device);
  const { bluetooth, droid, until, finish } = start(sim);
  t.after(finish);
  Object.assign(bluetooth.limits, { pause: 5, repeat: 100 });
  await bluetooth.choose();
  assert.equal(bluetooth.state, 'connected');
  assert.equal(log.filter((l) => l === 'connect').length, 3);
  assert.equal(sim.asleep, false);
  await until(() => droid.firmware && Number.isFinite(droid.telemetry.receivedAt));
});

test('a droid that never answers is not shown as connected', async () => {
  const { device, log } = fakeDevice(new SimulatedDroid(), { silent: true });
  offer(async () => device);
  const bluetooth = new Bluetooth();
  let ready = false;
  bluetooth.onReady = () => { ready = true; };
  Object.assign(bluetooth.limits, { pause: 5, repeat: 10, answer: 50 });
  await bluetooth.choose();
  assert.equal(ready, false);
  assert.equal(bluetooth.state, 'idle');
  assert.match(bluetooth.problem, /did not answer/);
  assert.equal(log.filter((l) => l === 'handle').length, 2); // the second try goes without
  assert.equal(device.gatt.connected, false);
});

test('every device can be listed when the droid is missing, and cancelling stops the tries', async () => {
  const { device, log } = fakeDevice(new SimulatedDroid(), { refuse: 9 });
  let asked;
  offer(async (options) => { asked = options; return device; });
  const bluetooth = new Bluetooth();
  bluetooth.limits.pause = 30;
  const choosing = bluetooth.choose({ everything: true });
  await new Promise((r) => setTimeout(r, 10));
  bluetooth.disconnect();
  await choosing;
  assert.equal(asked.acceptAllDevices, true);
  assert.equal(asked.filters, undefined);
  assert.equal(asked.optionalServices.length, 2);
  assert.equal(log.length, 1);
  assert.equal(bluetooth.state, 'idle');
  assert.equal(bluetooth.problem, null);
});
