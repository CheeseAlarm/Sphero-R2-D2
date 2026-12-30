// Runs the Bluetooth connection against a fake browser API with the simulated droid behind it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Bluetooth } from '../src/bluetooth.js';
import { Droid } from '../src/core/droid.js';
import { SimulatedDroid } from '../src/core/simulator.js';

function fakeDevice(sim, { silent = false } = {}) {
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
    writeValueWithResponse: (bytes) => operation(`write ${bytes.length}`, () => { if (unlocked && !silent) sim.write(bytes); }),
  });
  const unlock = { properties: { write: true }, writeValueWithResponse: (bytes) => operation('unlock', () => { unlocked = new TextDecoder().decode(bytes) === 'usetheforce...band'; }) };
  device.name = 'D2-1234';
  device.gatt = {
    connected: false,
    connect: async () => { device.gatt.connected = true; return device.gatt; },
    disconnect: () => { if (device.gatt.connected) { device.gatt.connected = false; device.dispatchEvent(new Event('gattserverdisconnected')); } },
    getPrimaryService: async (id) => ({ getCharacteristic: async () => (id.startsWith('00020001') ? unlock : api) }),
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
  assert.deepEqual(log.slice(0, 2), ['unlock', 'listen']);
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
  offer(async () => { throw Object.assign(new Error('Bluetooth adapter not available.'), { name: 'SomethingError' }); });
  await bluetooth.choose();
  assert.equal(bluetooth.problem, 'Bluetooth adapter not available.');
  const { device } = fakeDevice(new SimulatedDroid());
  device.gatt.connect = async () => { throw new Error('Out of range'); };
  offer(async () => device);
  await bluetooth.choose();
  assert.equal(bluetooth.state, 'idle');
  assert.match(bluetooth.problem, /Out of range/);
});
