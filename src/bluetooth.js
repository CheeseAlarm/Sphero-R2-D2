import { MODELS, modelOf } from './core/catalog.js';
import { commands } from './core/commands.js';
import { PacketDecoder, encode } from './core/packet.js';

const uuid = (short) => `${short}-574f-4f20-5370-6865726f2121`;
const API_SERVICE = uuid('00010001'), API = uuid('00010002');
const UNLOCK_SERVICE = uuid('00020001'), HANDLE = uuid('00020002'), UNLOCK = uuid('00020005');
/** The droid ignores everything until it is sent this phrase. */
const UNLOCK_PHRASE = new TextEncoder().encode('usetheforce...band');

export const isSupported = () => Boolean(globalThis.navigator?.bluetooth?.requestDevice);

/** A sleeping droid often refuses or drops the first connection, so each one is tried this many times. */
const TRIES = 3;

/** What to tell the user, by the step that failed. */
const ADVICE = {
  reach: (name) => `${name} could not be reached. It connects to one device at a time, so disconnect it from any other phone, tablet or computer and close other droid apps. Then set it on its charger until its lights come on, and try again.`,
  setup: (name) => `${name} was reached, but the connection failed while it was being set up. Set it on its charger until its lights come on, and try again. If it keeps failing, turn Bluetooth off and on.`,
  wake: (name) => `${name} connected but did not answer. It may still be asleep or out of charge. Set it on its charger until its lights come on, and try again.`,
};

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
  /** Whether the browser's list was last closed without choosing a droid. */
  nothingChosen = false;
  /** What happened while connecting, one line per step, for finding out why it failed. */
  log = [];
  /** How long to wait for one try, for the droid's answer, and between tries, in ms. */
  limits = { attempt: 20000, answer: 8000, repeat: 1000, pause: 1500 };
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

  #note(text) {
    this.log.push(`${new Date().toLocaleTimeString()} ${text}`);
    if (this.log.length > 60) this.log.shift();
  }

  /** Must be called from a tap: the browser shows its own list of droids, or of every device nearby. */
  async choose({ everything = false } = {}) {
    let device;
    this.nothingChosen = false;
    this.#note(everything ? 'Listing every device' : 'Listing droids');
    try {
      device = await navigator.bluetooth.requestDevice({
        ...(everything ? { acceptAllDevices: true } : { filters: Object.keys(MODELS).map((namePrefix) => ({ namePrefix })) }),
        optionalServices: [API_SERVICE, UNLOCK_SERVICE],
      });
    } catch (error) {
      this.#note(`Nothing chosen: ${error.name}: ${error.message}`);
      // Browsers report NotFoundError both when the user closes the list and when Bluetooth is off or blocked.
      const closed = /cancel/i.test(error.message) || (error.name === 'NotFoundError' && !/adapter|available|disabled|permission/i.test(error.message));
      this.nothingChosen = closed;
      this.#set('idle', closed ? null : `${error.message} Check that Bluetooth is on and that this browser is allowed to use it.`);
      return;
    }
    this.#release();
    this.#device = device;
    this.name = device.name || 'Droid';
    this.#note(`Chose ${this.name}`);
    device.addEventListener('gattserverdisconnected', this.#dropped);
    const attempt = ++this.#attempt;
    this.#set('connecting');
    for (let n = 1; ; n++) {
      try {
        return await this.#open(device, attempt, n);
      } catch (error) {
        if (attempt !== this.#attempt) return;
        console.warn('Connection failed:', error);
        if (device.gatt.connected) device.gatt.disconnect();
        if (n === TRIES) {
          this.#release();
          this.#set('idle', `${ADVICE[error.step](this.name)} (${error.message})`);
          return;
        }
        await wait(this.limits.pause);
        if (attempt !== this.#attempt) return;
      }
    }
  }

  /** Makes one try. Fails with an error whose step is a key of ADVICE. */
  async #open(device, attempt, n = 1) {
    let step = 'reach', over = false, link = null;
    const check = () => { if (over || attempt !== this.#attempt) throw new Error('Cancelled'); };
    const connect = async () => {
      const server = await device.gatt.connect();
      check();
      step = 'setup';
      this.#note('Reached');
      const service = await server.getPrimaryService(UNLOCK_SERVICE);
      check();
      // Other R2-D2 software also listens here before talking to the droid. Every second try goes
      // without, in case a browser or droid can't.
      if (n % 2) {
        try {
          await (await service.getCharacteristic(HANDLE)).startNotifications();
          this.#note('Listening on the control channel');
        } catch (error) { this.#note(`No control channel: ${error.message}`); }
        check();
      }
      await write(await service.getCharacteristic(UNLOCK), UNLOCK_PHRASE);
      check();
      this.#note('Unlocked');
      const api = await (await server.getPrimaryService(API_SERVICE)).getCharacteristic(API);
      check();
      await api.startNotifications();
      check();
      step = 'wake';
      link = new Link(api);
      await this.#wake(link, check);
    };
    this.#note(`Connecting, try ${n}`);
    try {
      await timeLimit(connect(), this.limits.attempt, 'No answer');
      check();
    } catch (error) {
      over = true;
      link?.close();
      this.#note(`Failed at ${step}: ${error.message}`);
      throw Object.assign(new Error(error.message), { step });
    }
    this.#note('Connected');
    this.#link?.close();
    this.#link = link;
    this.#set('connected');
    this.onReady(link, this.name, modelOf(this.name) ?? 'R2-D2');
  }

  /** Asks the droid to wake up until it answers, so that no setting is sent to a droid that is still asleep. */
  async #wake(link, check) {
    const decoder = new PacketDecoder();
    let answered;
    const answer = new Promise((resolve) => { answered = resolve; });
    link.onReceive = (bytes) => { if (decoder.feed(bytes).some((packet) => packet.isResponse)) answered(true); };
    const packet = encode({ ...commands.wake(), sequence: 0 });
    for (let waited = 0; waited < this.limits.answer; waited += this.limits.repeat) {
      link.write(packet);
      const awake = await Promise.race([answer, wait(this.limits.repeat)]);
      check();
      if (awake) {
        link.onReceive = null;
        return;
      }
    }
    throw new Error('No answer');
  }

  #dropped = async () => {
    if (this.state !== 'connected') return; // still connecting, where the error is handled, or let go on purpose
    this.#link?.close();
    this.#link = null;
    this.#note('Connection lost');
    this.#set('reconnecting');
    this.onLost();
    // Out of range or asleep. Keep trying, less and less often, for a few minutes.
    const attempt = ++this.#attempt, device = this.#device;
    for (let pause = 1000, n = 1; pause < 60000; pause *= 1.5, n++) {
      await wait(pause);
      if (attempt !== this.#attempt) return;
      try {
        return await this.#open(device, attempt, n);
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
