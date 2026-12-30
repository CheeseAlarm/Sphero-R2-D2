// Things the droid does by itself until it finishes or the user stops it.
//
// An activity has a title, a status, and step(context), called about 20 times a second. It returns a list of outputs:
//   ['drive', speed 0-1, heading] ['emote', id] ['sound', id] ['dome', degrees] ['stance', s] ['waddle', on] ['lights', {...}] ['finish', reason]
// The context is { now, telemetry, sensing, collisions, performing, canDrive, speedLimit, fullSpeed }.

import { add, clamp, headingOf, length, normalize, pathLength, point, polar, subtract, turnBetween } from './geometry.js';
import { emoteNamed, pick, randomSound, soundNamed } from './catalog.js';
import { TRIPOD } from './commands.js';

const SECONDS_PER_TURN = 0.7;
/** Too slow to move, but enough to make the droid take its driving stance. */
const GET_READY = 0.001;

export const straightRoute = (distance, heading, andBack) => {
  const start = point(0, 0), end = polar(heading, distance);
  return { name: 'Straight line', points: andBack ? [start, end, start] : [start, end] };
};

/** Drives through the points of a route, correcting itself with the droid's position sensor. */
export class RouteActivity {
  static ARRIVAL = 0.07;
  status = 'Getting ready';
  /** Where the droid is and has been, relative to the start of the route. */
  position = point(0, 0);
  trail = [];

  #target = 1;
  #origin = null;
  #heading = 0;
  #pivotUntil = 0;
  #lastNow = null;
  #speedNow = 0;
  #closest = Infinity;
  #closestAt = 0;

  constructor(route, { speed, loops = false, useSensors = true }) {
    Object.assign(this, { title: route.name, points: route.points, speed, loops, useSensors });
  }

  step(c) {
    const { points } = this;
    if (points.length < 2) return [['finish', 'The route is empty']];
    const start = points[0];
    const elapsed = this.#lastNow == null ? 0 : c.now - this.#lastNow;
    this.#lastNow = c.now;
    if (!c.canDrive) {
      this.#closestAt = c.now;
      return [['drive', GET_READY, headingOf(subtract(points[1], start))]];
    }

    if (this.useSensors && c.sensing) {
      this.#origin ??= subtract(c.telemetry.position, this.position);
      this.position = subtract(c.telemetry.position, this.#origin);
    } else {
      this.#origin = null;
      this.position = add(this.position, polar(this.#heading, this.#speedNow * c.fullSpeed * elapsed));
    }
    if (!this.trail.length || length(subtract(this.position, this.trail.at(-1))) > 0.03) this.trail.push(this.position);

    const offsetTo = (i) => subtract(subtract(points[i], start), this.position);
    const halt = (reason) => [['drive', 0, this.#heading], ['finish', reason]];
    let offset = offsetTo(this.#target);
    while (length(offset) < RouteActivity.ARRIVAL) {
      this.#target++;
      if (this.#target === points.length) {
        if (!this.loops || pathLength(points) < 4 * RouteActivity.ARRIVAL) return halt('Route complete');
        this.#target = 0;
      }
      this.#closest = Infinity;
      offset = offsetTo(this.#target);
    }
    const distance = length(offset);
    if (distance < this.#closest - 0.02) {
      this.#closest = distance;
      this.#closestAt = c.now;
    }
    if (distance > this.#closest + 1) return halt('Stopped: strayed from the route');
    if (c.now - this.#closestAt > 4) return halt('Stopped: something is in the way');

    const wanted = headingOf(offset);
    const turn = Math.abs(turnBetween(this.#heading, wanted));
    if (turn > 40) this.#pivotUntil = c.now + 0.2 + (SECONDS_PER_TURN * turn) / 360;
    this.#heading = wanted;
    this.status = this.#target === 0 ? 'Returning to start' : `Point ${this.#target} of ${points.length - 1}`;
    if (c.now < this.#pivotUntil) {
      this.#speedNow = 0;
      this.#closestAt = c.now;
    } else this.#speedNow = Math.min(this.speed, c.speedLimit) * clamp(distance / 0.35, 0.4, 1);
    return [['drive', this.#speedNow, wanted]];
  }
}

/** Wanders on its own, turns away from whatever it bumps into, and chatters now and then. */
export class PatrolActivity {
  title = 'Patrol';
  status = 'Getting ready';
  bumps = 0;

  #phase = 'turning';
  #until = 0;
  #heading = 0;
  #seen = null;
  #startedAt = null;
  #drivingSince = 0;
  #movingAt = 0;
  #nextTurn = 0;
  #nextChat = 0;

  constructor({ speed, chatty = true, minutes = null, random = Math.random }) {
    Object.assign(this, { speed, chatty, minutes, random });
  }

  #between(low, high) { return low + (high - low) * this.random(); }

  step(c) {
    if (this.#startedAt == null) {
      this.#startedAt = c.now;
      this.#nextChat = c.now + this.#between(8, 16);
    }
    if (this.minutes && c.now - this.#startedAt >= this.minutes * 60) return [['drive', 0, this.#heading], ['finish', 'Patrol complete']];
    const bumped = c.collisions > (this.#seen ?? c.collisions);
    this.#seen = c.collisions;

    if (this.#phase === 'performing') {
      if (c.now < this.#until && (c.performing || c.now < this.#until - 9)) return [];
      this.#phase = 'turning';
      this.#until = c.now + 0.3;
      return [];
    }
    if (!c.canDrive) return [['drive', GET_READY, this.#heading]];
    if (this.#phase === 'turning') {
      if (c.now < this.#until) return [['drive', 0, this.#heading]];
      this.#phase = 'driving';
      this.#drivingSince = this.#movingAt = c.now;
      this.#nextTurn = c.now + this.#between(3, 8);
      return [['drive', this.speed, this.#heading]];
    }

    this.status = 'Exploring';
    if (!c.sensing || length(c.telemetry.velocity) > 0.04) this.#movingAt = c.now;
    const stuck = c.now - this.#movingAt > 1.5;
    if (stuck || (bumped && c.now - this.#drivingSince > 0.3)) {
      this.bumps++;
      this.status = stuck ? 'Stuck, turning around' : 'Bumped into something';
      this.#heading = normalize(this.#heading + 180 + this.#between(-70, 70));
      this.#phase = 'turning';
      this.#until = c.now + 0.9;
      return [['drive', 0, this.#heading], ...(this.chatty ? [['sound', randomSound('Negative')]] : [])];
    }
    if (this.chatty && c.now >= this.#nextChat) {
      this.#nextChat = c.now + this.#between(12, 25);
      this.status = 'Looking around';
      this.#phase = 'performing';
      this.#until = c.now + 10;
      return [['drive', 0, this.#heading], ['emote', pick([13, 22, 35, 25, 26, 27])]];
    }
    if (c.now >= this.#nextTurn) {
      this.#nextTurn = c.now + this.#between(3, 8);
      this.#heading = normalize(this.#heading + this.#between(-60, 60));
    }
    return [['drive', this.speed, this.#heading]];
  }
}

const seconds = (s) => `${Number(s).toFixed(1)} s`;

/**
 * The kinds of step a routine can hold. `fields` are the numbers the editor shows: [key, label, unit, low, high, increment].
 * Every step is a plain object { type, ...values }, so routines can be saved and shared as JSON.
 */
export const STEP_TYPES = {
  emote: { label: 'Performance', start: { id: 12 }, title: (s) => `Perform: ${emoteNamed(s.id)?.title ?? s.id}` },
  sound: { label: 'Sound', start: { id: 2813 }, title: (s) => `Sound: ${soundNamed(s.id)?.title ?? s.id}` },
  drive: {
    label: 'Drive', start: { speed: 30, heading: 0, seconds: 1 },
    fields: [['speed', 'Speed', '%', 10, 100, 5], ['heading', 'Direction', '°', 0, 345, 15], ['seconds', 'Time', 's', 0.2, 10, 0.1]],
    title: (s) => `Drive ${s.heading}° at ${s.speed}% for ${seconds(s.seconds)}`,
  },
  spin: {
    label: 'Spin', start: { degrees: 360, seconds: 1.2 },
    fields: [['degrees', 'Turn', '°', -1080, 1080, 15], ['seconds', 'Time', 's', 0.3, 10, 0.1]],
    title: (s) => `Spin ${s.degrees}° in ${seconds(s.seconds)}`,
  },
  dome: { label: 'Turn dome', start: { degrees: 60 }, fields: [['degrees', 'Angle', '°', -160, 180, 5]], title: (s) => `Turn dome to ${s.degrees}°` },
  stance: { label: 'Change stance', start: { stance: TRIPOD }, title: (s) => `Stand on ${s.stance === TRIPOD ? 'three' : 'two'} legs` },
  waddle: { label: 'Waddle', start: { seconds: 3 }, fields: [['seconds', 'Time', 's', 0.5, 15, 0.5]], title: (s) => `Waddle for ${seconds(s.seconds)}` },
  lights: { label: 'Lights', start: { front: [255, 0, 0], back: [0, 0, 0], logic: 255, projector: 0 }, title: () => 'Set lights' },
  wait: { label: 'Wait', start: { seconds: 1 }, fields: [['seconds', 'Time', 's', 0.1, 15, 0.1]], title: (s) => `Wait ${seconds(s.seconds)}` },
};
export const stepTitle = (step) => STEP_TYPES[step.type].title(step);

export const EXAMPLE_ROUTINES = [
  {
    id: 'example-hello', name: 'Hello there',
    steps: [{ type: 'sound', id: 2813 }, { type: 'dome', degrees: -60 }, { type: 'wait', seconds: 0.6 }, { type: 'dome', degrees: 60 },
      { type: 'wait', seconds: 0.8 }, { type: 'dome', degrees: 0 }, { type: 'emote', id: 54 }],
  },
  {
    id: 'example-victory', name: 'Victory lap',
    steps: [{ type: 'lights', front: [0, 80, 255], logic: 255, projector: 255 }, { type: 'sound', id: 2600 }, { type: 'spin', degrees: 720, seconds: 2.4 },
      { type: 'drive', speed: 35, heading: 0, seconds: 1 }, { type: 'drive', speed: 35, heading: 180, seconds: 1 },
      { type: 'waddle', seconds: 2 }, { type: 'stance', stance: TRIPOD }],
  },
];

/** Plays a routine. Directions are relative to the way the droid faced at the start. */
export class RoutineActivity {
  index = 0;
  #startedAt = null;

  constructor(routine, { heading = 0, loops = false } = {}) {
    Object.assign(this, { title: routine.name, routineId: routine.id, steps: routine.steps, base: heading, heading, loops });
  }

  get status() { return this.index < this.steps.length ? stepTitle(this.steps[this.index]) : 'Done'; }

  step(c) {
    if (!this.steps.length) return [['finish', 'The routine is empty']];
    const s = this.steps[this.index];
    if ((s.type === 'drive' || s.type === 'spin') && !c.canDrive) {
      this.#startedAt = null;
      return [['drive', GET_READY, this.heading]];
    }
    const isNew = this.#startedAt == null;
    this.#startedAt ??= c.now;
    const elapsed = c.now - this.#startedAt;
    switch (s.type) {
      case 'emote':
        if (isNew) return [['emote', s.id]];
        // Performances report when they end. Twenty seconds covers a lost report.
        return (elapsed > 0.5 && !c.performing) || elapsed > 20 ? this.#advance() : [];
      case 'sound': return [['sound', s.id], ...this.#advance()];
      case 'drive':
        this.heading = normalize(this.base + s.heading);
        return elapsed < s.seconds ? [['drive', s.speed / 100, this.heading]] : [['drive', 0, this.heading], ...this.#advance()];
      case 'spin': {
        const duration = Math.max(s.seconds, (Math.abs(s.degrees) / 360) * SECONDS_PER_TURN);
        const now = normalize(this.heading + s.degrees * Math.min(elapsed / duration, 1));
        if (elapsed < duration) return [['drive', 0, now]];
        this.heading = now;
        return [['drive', 0, now], ...this.#advance()];
      }
      case 'dome': return [['dome', s.degrees], ...this.#advance()];
      case 'stance': return isNew ? [['stance', s.stance]] : elapsed > 2.5 ? this.#advance() : [];
      case 'waddle': return isNew ? [['waddle', true]] : elapsed >= s.seconds ? [['waddle', false], ...this.#advance()] : [];
      case 'lights': return [['lights', s], ...this.#advance()];
      default: return elapsed >= s.seconds ? this.#advance() : [];
    }
  }

  #advance() {
    this.#startedAt = null;
    this.index++;
    if (this.index < this.steps.length) return [];
    if (!this.loops) return [['finish', 'Routine complete']];
    this.index = 0;
    return [];
  }
}

/** Reactions placed along the running time of a film. Cues are { time, emote }. */
export class WatchActivity {
  title = 'Watch with me';
  time = 0;
  playing = false;
  #lastNow = null;
  #pending = null;

  constructor(cues = []) { this.cues = [...cues]; }

  get status() { return this.playing ? 'Watching' : 'Paused'; }
  play() { this.playing = true; this.#lastNow = null; }
  pause() { this.playing = false; }
  seek(time) { this.time = Math.max(0, time); }

  /** Performs a reaction now, and can keep it at this moment of the film. */
  react(emote, record = false) {
    this.#pending = emote;
    if (record) this.cues = [...this.cues, { time: this.time, emote }].sort((a, b) => a.time - b.time);
  }

  step(c) {
    // A reaction made by hand plays at once, and is not repeated when the clock passes the cue it just left.
    let emote = this.#pending;
    this.#pending = null;
    if (this.playing) {
      const before = this.time;
      if (this.#lastNow != null) this.time += c.now - this.#lastNow;
      this.#lastNow = c.now;
      emote ??= this.cues.findLast((cue) => cue.time > before && cue.time <= this.time)?.emote ?? null;
    }
    return emote == null ? [] : [['emote', emote]];
  }
}

/** Decides when a soundtrack got dramatic enough to deserve a reaction. */
export class LoudnessReactor {
  static REACTIONS = { startled: [50, 48, 36, 24], excited: [37, 41, 53, 12], calm: [35, 46, 52, 45] };
  #baseline = null;
  #loudSince = null;
  #quietSince = null;
  #last;

  /** @param sensitivity decibels above the running average that count as sudden */
  constructor(now = 0, sensitivity = 12) {
    this.sensitivity = sensitivity;
    this.#last = now - 5;
  }

  /** Takes the level in decibels about ten times a second. Returns 'startled', 'excited', 'calm' or null. */
  feed(level, now, minimumGap = 15) {
    if (!Number.isFinite(level)) return null;
    const base = this.#baseline ?? level, rise = level - base;
    this.#baseline = base + rise * 0.01; // averages over about ten seconds
    this.#loudSince = rise > this.sensitivity * 0.5 ? this.#loudSince ?? now : null;
    this.#quietSince = rise < -this.sensitivity * 0.6 ? this.#quietSince ?? now : null;
    if (now - this.#last < minimumGap) return null;
    let reaction = null;
    if (rise > this.sensitivity) reaction = 'startled';
    else if (this.#loudSince != null && now - this.#loudSince > 3) reaction = 'excited';
    else if (this.#quietSince != null && now - this.#quietSince > 6) reaction = 'calm';
    if (reaction) {
      this.#last = now;
      this.#loudSince = this.#quietSince = null;
    }
    return reaction;
  }
}
