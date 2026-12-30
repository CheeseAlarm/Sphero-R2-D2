import { NOTIFICATION, PacketDecoder, bytesOf, encode, readU16 } from './packet.js';
import { clamp, normalize, point, polar, turnBetween } from './geometry.js';
import { BIPOD, TRIPOD } from './commands.js';

/** A pretend droid that speaks the same protocol, for demo mode and tests. It lives in a square walled room. */
export class SimulatedDroid {
  onReceive = null;
  received = [];
  position = point(0, 0);
  velocity = point(0, 0);
  facing = 0;
  asleep = true;
  stance = BIPOD;
  /** Half the width of the room, in metres. */
  room = 1.5;
  /** Test aid: swallows this many commands without answering. */
  dropNext = 0;

  #decoder = new PacketDecoder();
  #speed = 0;
  #target = 0;
  #interval = 0;
  #clock;
  #nextStream = 0;
  #driveExpires = 0;
  #outbox = [];
  #touching = false;

  constructor(now = 0) { this.#clock = now; }

  write(bytes) {
    for (const packet of this.#decoder.feed(bytes)) {
      if (this.dropNext > 0) { this.dropNext--; continue; }
      this.received.push(packet);
      if (this.received.length > 5000) this.received.shift();
      const { device, command, sequence } = packet;
      this.#outbox.push({ at: this.#clock + 0.03, packet: { flags: 0x09, device, command, sequence, ...this.#handle(packet) } });
    }
  }

  #notify(device, command, data = [], after = 0) {
    this.#outbox.push({ at: this.#clock + after, packet: { flags: 0, device, command, sequence: NOTIFICATION, data } });
  }

  #handle({ device, command, data }) {
    switch ((device << 8) | command) {
      case 0x130d: this.asleep = false; break;
      case 0x1301: this.asleep = true; this.#speed = 0; break;
      case 0x1303: return { data: bytesOf.u16(358) };
      case 0x1304: return { data: [3] };
      case 0x1100: return { data: [0, 7, 0, 0, 0, 1] };
      case 0x1607:
        if (data[0] && this.stance !== TRIPOD) return { error: 6 };
        this.#speed = data[0] / 255;
        this.#target = readU16(data, 1);
        this.#driveExpires = this.#clock + 2;
        break;
      case 0x1606: this.facing = this.#target = 0; break;
      case 0x1813: this.position = point(0, 0); break;
      case 0x1800: this.#interval = readU16(data) / 1000; break;
      case 0x1705: this.#notify(0x17, 0x11, [], 2.5); break;
      case 0x170d:
        if (data[0] === 1 || data[0] === 2) {
          this.stance = data[0] === 1 ? TRIPOD : BIPOD;
          this.#notify(0x17, 0x26, [], 1);
        }
        break;
      case 0x1725: return { data: [this.stance === TRIPOD ? 1 : 2] };
      case 0x1714: return { data: bytesOf.float(0) };
    }
    return {};
  }

  advance(now) {
    const dt = clamp(now - this.#clock, 0, 0.2);
    this.#clock = now;
    if (now > this.#driveExpires) this.#speed = 0;
    this.facing = normalize(this.facing + clamp(turnBetween(this.facing, this.#target), -514 * dt, 514 * dt));
    this.velocity = polar(this.facing, this.#speed); // 1 m/s at full power
    const x = this.position.x + this.velocity.x * dt, y = this.position.y + this.velocity.y * dt;
    this.position = point(clamp(x, -this.room, this.room), clamp(y, -this.room, this.room));
    const hit = this.position.x !== x || this.position.y !== y;
    if (hit) this.velocity = point(0, 0);
    if (hit && !this.#touching) this.#notify(0x18, 0x12, new Array(18).fill(0));
    this.#touching = hit;
    if (this.#interval && now >= this.#nextStream) {
      this.#nextStream = now + this.#interval;
      const values = [0, 0, turnBetween(0, this.facing), 0, 0, 1, this.position.x, this.position.y, this.velocity.x, this.velocity.y];
      this.#notify(0x18, 0x02, values.flatMap(bytesOf.float));
    }
    const due = this.#outbox.filter((e) => e.at <= now);
    this.#outbox = this.#outbox.filter((e) => e.at > now);
    for (const { packet } of due) {
      // Real notifications arrive in pieces of at most 20 bytes.
      const bytes = encode(packet);
      for (let i = 0; i < bytes.length; i += 20) this.onReceive?.(bytes.slice(i, i + 20));
    }
  }
}
