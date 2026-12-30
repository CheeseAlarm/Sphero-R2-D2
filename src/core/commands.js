import { bytesOf } from './packet.js';
import { clamp, normalize } from './geometry.js';

/**
 * A request to the droid.
 * - key: a waiting command is replaced by a newer one with the same key, so controls never lag behind the finger.
 * - urgent: jumps ahead of everything that is waiting.
 * - retries: how often to repeat it if no answer comes.
 */
const make = (device, command, data = [], options = {}) => ({ device, command, data, key: null, urgent: false, retries: 0, ...options });

export const TRIPOD = 'tripod', BIPOD = 'bipod';
export const DOME_MIN = -160, DOME_MAX = 180;

// Attitude, acceleration, position and velocity: ten floats, in that order.
const SENSOR_MASK = 0x7e078;

export const commands = {
  // Power (0x13), system (0x11)
  wake: () => make(0x13, 0x0d, [], { retries: 2 }),
  sleep: () => make(0x13, 0x01, [], { urgent: true, retries: 2 }),
  batteryVoltage: () => make(0x13, 0x03, [], { key: 'volts' }),
  batteryState: () => make(0x13, 0x04, [], { key: 'battery' }),
  firmware: () => make(0x11, 0x00, [], { retries: 1 }),

  // Driving (0x16). Speed is 0 to 255; heading is clockwise from the direction the droid was aimed.
  drive: (speed, heading) =>
    make(0x16, 0x07, [speed, ...bytesOf.u16(Math.round(normalize(heading)) % 360), 0], { key: 'drive', urgent: speed === 0, retries: speed === 0 ? 3 : 0 }),
  resetHeading: () => make(0x16, 0x06, [], { retries: 2 }),

  // Dome, legs and performances (0x17)
  dome: (degrees) => make(0x17, 0x0f, bytesOf.float(clamp(degrees, DOME_MIN, DOME_MAX)), { key: 'dome' }),
  domePosition: () => make(0x17, 0x14),
  stance: (stance) => make(0x17, 0x0d, [stance === TRIPOD ? 1 : 2], { key: 'legs', retries: 1 }),
  waddle: () => make(0x17, 0x0d, [3], { key: 'legs' }),
  stopLegs: () => make(0x17, 0x0d, [0], { key: 'legs', urgent: true, retries: 2 }),
  legState: () => make(0x17, 0x25, [], { key: 'legState' }),
  enableLegEvents: () => make(0x17, 0x2a, [1], { retries: 1 }),
  emote: (id) => make(0x17, 0x05, bytesOf.u16(id), { key: 'emote' }),
  stopEmote: () => make(0x17, 0x2b, [], { key: 'emote', urgent: true, retries: 2 }),
  idleAnimations: (on) => make(0x17, 0x2c, [on ? 1 : 0], { key: 'idle', retries: 1 }),

  // Sensors (0x18)
  streamSensors: (milliseconds) => make(0x18, 0x00, [...bytesOf.u16(milliseconds), 0, ...bytesOf.u32(SENSOR_MASK)], { retries: 2 }),
  resetPosition: () => make(0x18, 0x13, [], { retries: 1 }),
  // With this flag off, the position's Y axis always points along heading 0.
  alignPosition: () => make(0x18, 0x17, [0], { retries: 1 }),
  // Lower is more sensitive. All four thresholds get the same value because published sources disagree on their order.
  detectCollisions: (threshold) => make(0x18, 0x11, [1, threshold, threshold, threshold, threshold, 50], { key: 'collision', retries: 2 }),

  // Sound and light (0x1A)
  sound: (id) => make(0x1a, 0x07, [...bytesOf.u16(id), 0], { key: 'sound' }),
  stopSound: () => make(0x1a, 0x0a, [], { key: 'sound', urgent: true, retries: 1 }),
  volume: (level) => make(0x1a, 0x08, [level], { key: 'volume', retries: 1 }),
  /** Takes any of front: [r, g, b], logic: 0-255, back: [r, g, b], projector: 0-255. Lights left out don't change. */
  lights({ front, logic, back, projector }) {
    let mask = 0;
    const values = [];
    if (front) { mask |= 0x07; values.push(...front); }
    if (logic != null) { mask |= 0x08; values.push(logic); }
    if (back) { mask |= 0x70; values.push(...back); }
    if (projector != null) { mask |= 0x80; values.push(projector); }
    return make(0x1a, 0x0e, [...bytesOf.u16(mask), ...values], { key: `lights${mask}` });
  },
  idleLights: () => make(0x1a, 0x19),
};

/** Sends one command at a time, spaced so the droid keeps up, and repeats the ones that matter if they get lost. */
export class CommandQueue {
  /** Shortest gap between commands in seconds. 0.12 is the figure other R2-D2 libraries use. */
  static SPACING = 0.12;
  static TIMEOUT = 0.6;

  waiting = [];
  #sent = null;
  #lastSent = -Infinity;
  #sequence = 0;

  add(command) {
    const { key } = command;
    if (key) {
      const index = this.waiting.findIndex((c) => c.key === key);
      // A waiting stop still goes out before whatever comes next.
      if (!command.urgent && index >= 0 && !this.waiting[index].urgent) {
        this.waiting[index] = command;
        return;
      }
      this.waiting = this.waiting.filter((c) => c.key !== key || (c.urgent && !command.urgent));
    }
    if (command.urgent) {
      const index = this.waiting.findIndex((c) => !c.urgent);
      this.waiting.splice(index < 0 ? this.waiting.length : index, 0, command);
    } else this.waiting.push(command);
  }

  /** Returns the next packet to transmit, or null if it is not time yet. */
  next(now) {
    if (this.#sent) {
      if (now - this.#sent.at < CommandQueue.TIMEOUT) return null;
      const lost = this.#sent.command;
      this.#sent = null;
      this.#retry(lost);
    }
    if (now - this.#lastSent < CommandQueue.SPACING || !this.waiting.length) return null;
    const command = this.waiting.shift();
    const sequence = this.#sequence;
    this.#sequence = (sequence + 1) % 0xff;
    this.#sent = { command, sequence, at: now };
    this.#lastSent = now;
    return { device: command.device, command: command.command, sequence, data: command.data };
  }

  /** Records the droid's answer. Returns whether it belongs to the command in progress. */
  acknowledge(packet) {
    const sent = this.#sent;
    if (!sent || sent.sequence !== packet.sequence || sent.command.device !== packet.device || sent.command.command !== packet.command) return false;
    this.#sent = null;
    if (packet.error === 0x08) this.#retry(sent.command); // busy
    return true;
  }

  #retry(command) {
    // Never bring back something a newer command has replaced.
    if (command.retries > 0 && !(command.key && this.waiting.some((c) => c.key === command.key))) this.add({ ...command, retries: command.retries - 1 });
  }
}
