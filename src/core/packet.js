// The droid's Bluetooth message format:
//   8D | flags | [target] | [source] | device | command | sequence | [error] | data... | checksum | D8
// The bytes AB, 8D and D8 are escaped wherever they occur between the two markers.

const START = 0x8d, END = 0xd8, ESCAPE = 0xab;
const ESCAPE_MASK = 0x88; // AB<->23, 8D<->05, D8<->50
const RESPONSE = 0x01, HAS_TARGET = 0x10, HAS_SOURCE = 0x20;

/** "Please answer" plus "this counts as activity", which resets the droid's sleep timer. */
export const REQUEST = 0x0a;
/** The sequence number of messages the droid sends unprompted. */
export const NOTIFICATION = 0xff;

const checksum = (bytes) => ~bytes.reduce((sum, byte) => sum + byte, 0) & 0xff;

export function encode({ flags = REQUEST, device, command, sequence, error = 0, data = [] }) {
  const body = [flags, device, command, sequence, ...(flags & RESPONSE ? [error] : []), ...data];
  body.push(checksum(body));
  const escaped = body.flatMap((b) => (b === ESCAPE || b === START || b === END ? [ESCAPE, b ^ ESCAPE_MASK] : [b]));
  return Uint8Array.from([START, ...escaped, END]);
}

function parse(body) {
  if (body.length < 5 || checksum(body.slice(0, -1)) !== body.at(-1)) return null;
  const rest = body.slice(0, -1);
  const flags = rest.shift();
  if (flags & HAS_TARGET) rest.shift();
  if (flags & HAS_SOURCE) rest.shift();
  const isResponse = Boolean(flags & RESPONSE);
  if (rest.length < (isResponse ? 4 : 3)) return null;
  const [device, command, sequence] = rest.splice(0, 3);
  const error = isResponse ? rest.shift() : 0;
  return { flags, isResponse, device, command, sequence, error, data: rest };
}

/** Rebuilds packets from Bluetooth notifications, which split and join them freely. */
export class PacketDecoder {
  #body = null;
  #escaping = false;

  feed(bytes) {
    const packets = [];
    for (const byte of bytes) {
      if (byte === START) {
        this.#body = [];
        this.#escaping = false;
      } else if (byte === END) {
        const packet = this.#body && !this.#escaping ? parse(this.#body) : null;
        if (packet) packets.push(packet);
        this.#body = null;
        this.#escaping = false;
      } else if (byte === ESCAPE) {
        this.#escaping = true;
      } else if (this.#body) {
        this.#body.push(this.#escaping ? byte ^ ESCAPE_MASK : byte);
        this.#escaping = false;
        if (this.#body.length > 512) this.#body = null;
      }
    }
    return packets;
  }
}

/** Big-endian numbers, as the droid sends and expects them. */
export const bytesOf = {
  u16: (n) => [(n >> 8) & 0xff, n & 0xff],
  u32: (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff],
  float(n) {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, n);
    return [...new Uint8Array(view.buffer)];
  },
};
export const readU16 = (data, at = 0) => (at + 2 <= data.length ? (data[at] << 8) | data[at + 1] : null);
export const readFloat = (data, at = 0) =>
  at + 4 <= data.length ? new DataView(Uint8Array.from(data.slice(at, at + 4)).buffer).getFloat32(0) : null;
