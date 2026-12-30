import { MODELS, modelOf } from './core/catalog.js';

const uuid = (short) => `${short}-574f-4f20-5370-6865726f2121`;
const API_SERVICE = uuid('00010001'), API = uuid('00010002');
const UNLOCK_SERVICE = uuid('00020001'), UNLOCK = uuid('00020005');
/** The droid ignores everything until it is sent this phrase. */
const UNLOCK_PHRASE = new TextEncoder().encode('usetheforce...band');

export const isSupported = () => Boolean(globalThis.navigator?.bluetooth?.requestDevice);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const timeLimit = (promise, ms, message) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
};

function write(characteristic, bytes) {
  if (characteristic.properties?.write && characteristic.writeValueWithResponse) return characteristic.writeValueWithResponse(bytes);
  if (characteristic.properties?.writeWithoutResponse && characteristic.writeValueWithoutResponse) return characteristic.writeValueWithoutResponse(bytes);
  return characteristic.writeValue(bytes);
}

/** Carries bytes to and from the droid. Browsers allow only one Bluetooth operation at a time, so writes wait in line. */
class Link {
  onReceive = null;
  #characteristic;
  #line = Promise.resolve();
  #closed = false;

  constructor(characteristic) {
    this.#characteristic = characteristic;
    this.listener = ({ target: { value } }) => this.onReceive?.(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    characteristic.addEventListener('characteristicvaluechanged', this.listener);
  }

  write(bytes) {
    // The droid accepts at most 20 bytes per write.
    for (let i = 0; i < bytes.length; i += 20) {
      const piece = bytes.slice(i, i + 20);
      // A failed write is not repeated here: the command queue does that for the commands that matter.
      this.#line = this.#line.then(() => (this.#closed ? null : write(this.#characteristic, piece))).catch((e) => console.warn('Bluetooth write failed:', e.message));
    }
  }

  close() {
    this.#closed = true;
    this.#characteristic.removeEventListener('characteristicvaluechanged', this.listener);
  }
}

/** Connects to a droid and keeps it connected. Calls onReady(link, name, model), onLost() and onChange(). */
export class Bluetooth {
  /** idle, connecting, reconnecting or connected */
  state = 'idle';
  problem = null;
  name = '';
  onReady = () => {};
  onLost = () => {};
  onChange = () => {};

  #device = null;
  #link = null;
  #attempt = 0;

  #set(state, problem = null) {
    this.state = state;
    this.problem = problem;
    this.onChange();
  }

  /** Must be called from a tap: the browser shows its own list of droids. */
  async choose() {
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({
        filters: Object.keys(MODELS).map((namePrefix) => ({ namePrefix })),
        optionalServices: [API_SERVICE, UNLOCK_SERVICE],
      });
    } catch (error) {
      // NotFoundError is what browsers report when the user closes the list.
      if (error.name !== 'NotFoundError' && !/cancel/i.test(error.message)) this.#set('idle', error.message);
      return;
    }
    this.#release();
    this.#device = device;
    this.name = device.name ?? 'Droid';
    device.addEventListener('gattserverdisconnected', this.#dropped);
    const attempt = ++this.#attempt;
    this.#set('connecting');
    try {
      await this.#open(device, attempt);
    } catch (error) {
      if (attempt !== this.#attempt) return;
      console.warn('Connection failed:', error);
      this.#release();
      this.#set('idle', `${this.name} did not connect. Set it on its charger for a moment to wake it, close other apps that may be using it, and try again. (${error.message})`);
    }
  }

  async #open(device, attempt) {
    const current = () => { if (attempt !== this.#attempt) throw new Error('Cancelled'); };
    const connect = async () => {
      const server = await device.gatt.connect();
      current();
      const unlock = await (await server.getPrimaryService(UNLOCK_SERVICE)).getCharacteristic(UNLOCK);
      await write(unlock, UNLOCK_PHRASE);
      const api = await (await server.getPrimaryService(API_SERVICE)).getCharacteristic(API);
      await api.startNotifications();
      current();
      return api;
    };
    const api = await timeLimit(connect(), 20000, 'No answer');
    this.#link?.close();
    this.#link = new Link(api);
    this.#set('connected');
    this.onReady(this.#link, this.name, modelOf(this.name) ?? 'R2-D2');
  }

  #dropped = async () => {
    if (this.state !== 'connected') return; // still connecting, where the error is handled, or let go on purpose
    this.#link?.close();
    this.#link = null;
    this.#set('reconnecting');
    this.onLost();
    // Out of range or asleep. Keep trying, less and less often, for a few minutes.
    const attempt = ++this.#attempt, device = this.#device;
    for (let pause = 1000; pause < 60000; pause *= 1.5) {
      await wait(pause);
      if (attempt !== this.#attempt) return;
      try {
        return await this.#open(device, attempt);
      } catch {
        if (attempt !== this.#attempt) return;
        if (device.gatt.connected) device.gatt.disconnect();
      }
    }
    this.#release();
    this.#set('idle', `Lost ${this.name}. Wake it up and connect again.`);
  };

  #release() {
    this.#attempt++;
    this.#link?.close();
    this.#link = null;
    const device = this.#device;
    this.#device = null;
    if (!device) return;
    device.removeEventListener('gattserverdisconnected', this.#dropped);
    try { device.gatt.disconnect(); } catch { /* already gone */ }
  }

  disconnect() {
    const wasConnected = this.state === 'connected';
    this.#release();
    this.#set('idle');
    if (wasConnected) this.onLost();
  }
}
