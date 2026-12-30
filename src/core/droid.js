import { PacketDecoder, encode, readFloat, readU16 } from './packet.js';
import { BIPOD, CommandQueue, DOME_MAX, DOME_MIN, TRIPOD, commands } from './commands.js';
import { clamp, length, normalize, point, subtract } from './geometry.js';

const POWER = ['Charged', 'Charging', 'On battery', 'On battery', 'Low battery', 'Battery critical'];
const NO_TELEMETRY = { position: point(0, 0), velocity: point(0, 0), acceleration: 0, receivedAt: -Infinity };
/** How often the current drive command is repeated while moving. The droid stops by itself if they cease. */
const DRIVE_REPEAT = 0.2;
const toByte = (fraction) => Math.round(clamp(fraction, 0, 1) * 255);

/**
 * The connected droid: everything the screens show, and everything they can ask for.
 * It talks through a link, an object with write(bytes) and a settable onReceive(bytes).
 * Time only passes through tick(now), in seconds, so tests can run it on a fake clock.
 */
export class Droid {
  /** Settings. Speeds are fractions of full power. */
  settings = { speedLimit: 0.5, volume: 0.6, bumpSensitivity: 0.5, idleAnimations: false, fullSpeed: 1, useSensors: true };
  /** Lifts the speed limit for hand driving while held. */
  boosting = false;

  #link = null;
  #now = 0;

  constructor(settings = {}) {
    Object.assign(this.settings, settings);
    this.#reset();
  }

  #reset() {
    this.connected = false;
    this.name = this.model = '';
    this.firmware = this.volts = this.power = this.stance = null;
    this.domeAngle = this.heading = this.speed = 0;
    this.waddling = this.performing = this.aiming = false;
    this.telemetry = NO_TELEMETRY;
    this.activity = null;
    /** Why the last activity ended. */
    this.notice = null;
    this.queue = new CommandQueue();
    this.decoder = new PacketDecoder();
    this.lastDrive = this.lastBump = -Infinity;
    this.sentDrive = this.stanceDeadline = this.stanceTarget = null;
    this.performanceDeadline = this.lastPoll = 0;
    this.resetTrip();
  }

  resetTrip() { this.distance = this.topSpeed = this.peakAcceleration = this.collisions = 0; }

  /** A rough figure: 3.4 V is treated as empty and 3.65 V as full. */
  get batteryLevel() { return this.volts == null ? null : clamp((this.volts - 3.4) / 0.25, 0, 1); }

  // Connection

  attach(link, name, model) {
    this.detach();
    this.#link = link;
    Object.assign(this, { connected: true, name, model, lastPoll: this.#now });
    link.onReceive = (bytes) => this.#receive(bytes);
    const { volume, idleAnimations } = this.settings;
    [commands.wake(), commands.volume(toByte(volume)), commands.firmware(), commands.batteryVoltage(), commands.batteryState(), commands.enableLegEvents(),
      commands.legState(), commands.domePosition(), commands.alignPosition(), this.#collisionCommand(), commands.idleAnimations(idleAnimations),
      commands.streamSensors(100)].forEach((c) => this.#send(c));
  }

  detach() {
    if (this.#link) this.#link.onReceive = null;
    this.#link = null;
    this.#reset();
  }

  #send(command) { if (this.connected) this.queue.add(command); }
  #collisionCommand() { return commands.detectCollisions(Math.round(150 - 110 * clamp(this.settings.bumpSensitivity, 0, 1))); }

  set(name, value) {
    this.settings[name] = value;
    if (name === 'volume') this.#send(commands.volume(toByte(value)));
    if (name === 'idleAnimations') this.#send(commands.idleAnimations(value));
    if (name === 'bumpSensitivity') this.#send(this.#collisionCommand());
  }

  // Driving

  /** Drives by hand, taking over from whatever the droid was doing. Speed is 0 to 1 of the speed limit. */
  drive(speed, heading = this.heading) {
    if (!this.connected || this.aiming) return;
    if (speed > 0) this.endActivity(null);
    else if (this.activity) return; // an idle stick doesn't disturb an activity
    this.#setDrive(speed * (this.boosting ? 1 : this.settings.speedLimit), speed > 0 ? heading : this.heading);
  }

  #setDrive(speed, heading) {
    this.speed = clamp(speed, 0, 1);
    this.heading = normalize(heading);
    if (!this.speed) return;
    if (this.performing) this.#stopPerformance();
    if (this.waddling) this.#stopWaddle();
    if (this.stance !== TRIPOD && this.stanceTarget !== TRIPOD) this.setStance(TRIPOD);
  }

  get #canDrive() { return this.stance === TRIPOD && this.stanceDeadline == null && !this.waddling; }

  /** Halts everything at once. */
  stop() {
    this.endActivity(null);
    this.speed = 0;
    this.aiming = this.performing = this.boosting = false;
    if (!this.connected) return;
    if (this.waddling) this.#stopWaddle();
    this.#send(commands.stopSound());
    this.#send(commands.stopEmote());
    this.#sendDrive(true);
  }

  #sendDrive(force = false) {
    const speed = this.speed > 0 ? Math.max(toByte(this.speed), 1) : 0;
    if (speed && !this.#canDrive) return;
    const heading = Math.round(this.heading) % 360;
    const last = this.sentDrive;
    const changed = last ? last.speed !== speed || last.heading !== heading : speed > 0 || this.aiming || this.activity;
    const gap = this.#now - this.lastDrive;
    if (!force && !(changed && gap >= 0.05) && !(speed && gap >= DRIVE_REPEAT)) return;
    this.sentDrive = { speed, heading };
    this.lastDrive = this.#now;
    this.#send(commands.drive(speed, heading));
  }

  // Aiming: turn the droid until its front points away from the user, then call that heading 0.

  beginAiming() {
    if (!this.connected) return;
    this.endActivity(null);
    this.speed = 0;
    this.aiming = true;
    if (this.stance !== TRIPOD) this.setStance(TRIPOD);
    this.setLights({ back: [0, 0, 255] });
  }

  aim(heading) { if (this.aiming) this.heading = normalize(heading); }

  endAiming() {
    if (!this.aiming) return;
    this.aiming = false;
    this.#sendDrive(true);
    this.#send(commands.resetHeading());
    this.#send(commands.resetPosition());
    this.setLights({ back: [0, 0, 0] });
    this.heading = 0;
    this.sentDrive = { speed: 0, heading: 0 };
  }

  // Body

  turnDome(degrees) {
    this.domeAngle = clamp(degrees, DOME_MIN, DOME_MAX);
    this.#send(commands.dome(this.domeAngle));
  }

  setStance(stance) {
    if (!this.connected) return;
    if (stance === BIPOD && this.speed) {
      this.speed = 0;
      this.#sendDrive(true);
    }
    this.waddling = false;
    this.stanceTarget = stance;
    this.stanceDeadline = this.#now + 3;
    this.#send(commands.stance(stance));
  }

  setWaddle(on) {
    if (!this.connected || on === this.waddling) return;
    if (!on) return this.#stopWaddle();
    if (this.speed) {
      this.speed = 0;
      this.#sendDrive(true);
    }
    this.waddling = true;
    this.stance = null;
    this.#send(commands.waddle());
  }

  #stopWaddle() {
    this.waddling = false;
    this.#send(commands.stopLegs());
    this.#send(commands.legState());
  }

  perform(emote) {
    if (!this.connected) return;
    this.endActivity(null);
    this.#startPerformance(emote);
  }

  #startPerformance(id) {
    this.speed = 0;
    if (this.sentDrive?.speed) this.#sendDrive(true);
    this.performing = true;
    this.performanceDeadline = this.#now + 20;
    this.#send(commands.emote(id));
  }

  #stopPerformance() {
    this.performing = false;
    this.#send(commands.stopEmote());
    this.#send(commands.legState());
  }

  #finishPerformance() {
    this.performing = false;
    this.#send(commands.legState()); // a performance can leave the droid on two legs or three
  }

  play(sound) { this.#send(commands.sound(sound)); }
  stopSound() { this.#send(commands.stopSound()); }
  setLights(lights) { this.#send(commands.lights(lights)); }
  resumeAutomaticLights() { this.#send(commands.idleLights()); }
  sleep() { this.stop(); this.#send(commands.sleep()); }

  // Activities

  start(activity) {
    if (!this.connected) return;
    this.endActivity(null);
    this.aiming = this.boosting = false;
    if (this.speed) {
      this.speed = 0;
      this.#sendDrive(true);
    }
    if (this.performing) this.#stopPerformance();
    if (this.waddling) this.#stopWaddle();
    this.notice = null;
    this.activity = activity;
  }

  endActivity(reason) {
    if (!this.activity) return;
    this.activity = null;
    this.notice = reason;
    this.speed = 0;
    if (this.waddling) this.#stopWaddle();
    if (this.sentDrive?.speed) this.#sendDrive(true);
  }

  #apply([type, a, b]) {
    if (type === 'drive') this.#setDrive(Math.min(a, this.settings.speedLimit), b);
    else if (type === 'emote') this.#startPerformance(a);
    else if (type === 'sound') this.play(a);
    else if (type === 'dome') this.turnDome(a);
    else if (type === 'stance') this.setStance(a);
    else if (type === 'waddle') this.setWaddle(a);
    else if (type === 'lights') this.setLights(a);
    else if (type === 'finish') this.endActivity(a);
  }

  /** Call about 20 times a second with a steadily increasing clock, in seconds. */
  tick(now) {
    this.#now = now;
    if (!this.connected) return;
    if (this.stanceDeadline != null && now >= this.stanceDeadline) this.#finishStance();
    if (this.performing && now >= this.performanceDeadline) this.#finishPerformance();
    if (this.activity) {
      const { speedLimit, fullSpeed } = this.settings;
      const outputs = this.activity.step({
        now, speedLimit, fullSpeed, telemetry: this.telemetry, sensing: now - this.telemetry.receivedAt < 1,
        collisions: this.collisions, performing: this.performing, canDrive: this.#canDrive,
      });
      outputs.forEach((o) => this.#apply(o));
    }
    if (this.speed || this.aiming || this.sentDrive || this.activity) if (!this.performing) this.#sendDrive();
    if (now - this.lastPoll >= 30) {
      this.lastPoll = now;
      this.#send(commands.batteryVoltage());
      this.#send(commands.batteryState());
    }
    const packet = this.queue.next(now);
    if (packet) this.#link.write(encode(packet));
  }

  #finishStance() {
    this.stance = this.stanceTarget;
    this.stanceDeadline = this.stanceTarget = null;
  }

  // Messages from the droid

  #receive(bytes) {
    for (const packet of this.decoder.feed(bytes)) {
      if (!packet.isResponse) this.#handleEvent(packet);
      else if (this.queue.acknowledge(packet) && packet.error === 0) this.#handleAnswer(packet);
    }
  }

  #handleAnswer({ device, command, data }) {
    switch ((device << 8) | command) {
      case 0x1303: { const raw = readU16(data); if (raw != null) this.volts = raw / 100; break; }
      case 0x1304: this.power = POWER[data[0]] ?? null; break;
      case 0x1100: if (data.length >= 6) this.firmware = [0, 2, 4].map((i) => readU16(data, i)).join('.'); break;
      case 0x1725: if (this.stanceDeadline == null) this.stance = { 1: TRIPOD, 2: BIPOD }[data[0]] ?? null; break;
      case 0x1714: { const angle = readFloat(data); if (angle >= DOME_MIN && angle <= DOME_MAX) this.domeAngle = Math.round(angle); break; }
    }
  }

  #handleEvent({ device, command, data }) {
    switch ((device << 8) | command) {
      case 0x1711: if (this.performing) this.#finishPerformance(); break;
      case 0x1726: if (this.stanceDeadline != null) this.#finishStance(); break;
      case 0x1802: this.#updateTelemetry(data); break;
      case 0x1812:
        if (this.#now - this.lastBump > 0.5) {
          this.lastBump = this.#now;
          this.collisions++;
        }
        break;
      case 0x1306: this.power = POWER[data[0]] ?? null; break;
    }
  }

  #updateTelemetry(data) {
    if (data.length !== 40) return;
    const v = Array.from({ length: 10 }, (_, i) => readFloat(data, i * 4));
    if (!v.every(Number.isFinite)) return;
    const next = { yaw: v[2], acceleration: Math.hypot(v[3], v[4], v[5]), position: point(v[6], v[7]), velocity: point(v[8], v[9]), receivedAt: this.#now };
    if (Number.isFinite(this.telemetry.receivedAt)) {
      const moved = length(subtract(next.position, this.telemetry.position));
      // Larger jumps are the position being reset, not travel.
      if (moved > 0.002 && moved < 0.6) this.distance += moved;
    }
    this.topSpeed = Math.max(this.topSpeed, length(next.velocity));
    this.peakAcceleration = Math.max(this.peakAcceleration, next.acceleration);
    this.telemetry = next;
  }
}
