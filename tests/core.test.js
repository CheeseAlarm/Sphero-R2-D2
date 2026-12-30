import test from 'node:test';
import assert from 'node:assert/strict';
import { PacketDecoder, encode } from '../src/core/packet.js';
import { CommandQueue, commands } from '../src/core/commands.js';
import { point, simplify, stickToDrive, turnBetween } from '../src/core/geometry.js';
import { EMOTES, SOUNDS, emoteNamed, modelOf, soundNamed } from '../src/core/catalog.js';
import { LoudnessReactor, STEP_TYPES, stepTitle } from '../src/core/activities.js';
import { moodCaption, moodFor, parseOrder } from '../src/core/language.js';


test('matches published packet captures', () => {
  // From astagi's article on reverse-engineering R2-D2.
  assert.deepEqual([...encode({ device: 0x13, command: 0x0d, sequence: 0 })], [0x8d, 0x0a, 0x13, 0x0d, 0x00, 0xd5, 0xd8]);
  assert.deepEqual([...encode({ device: 0x13, command: 0x01, sequence: 0x20 })], [0x8d, 0x0a, 0x13, 0x01, 0x20, 0xc1, 0xd8]);
});

test('escaping survives a round trip in pieces', () => {
  const data = [0xab, 0x8d, 0xd8, 0x23, 0x05, 0x50, 0];
  const bytes = [1, 2, 0xd8, ...[0, 1, 2].flatMap((sequence) => [...encode({ flags: 9, device: 0x17, command: 5, sequence, data })])];
  const decoder = new PacketDecoder(), got = [];
  for (let i = 0; i < bytes.length; i += 3) got.push(...decoder.feed(bytes.slice(i, i + 3)));
  assert.deepEqual(got.map((p) => p.sequence), [0, 1, 2]);
  assert.deepEqual(got[0].data, data);
});

test('a damaged packet is dropped and the next one read', () => {
  const bad = [...encode({ device: 1, command: 2, sequence: 3, data: [4] })];
  bad[2] ^= 1;
  const got = new PacketDecoder().feed([...bad, ...bad.slice(0, -1), ...encode({ device: 1, command: 2, sequence: 4 })]);
  assert.deepEqual(got.map((p) => p.sequence), [4]);
});

test('command bytes', () => {
  assert.deepEqual(commands.drive(100, 270).data, [100, 1, 14, 0]);
  assert.deepEqual(commands.drive(100, -90).data, [100, 1, 14, 0]);
  assert.deepEqual(commands.drive(100, 359.7).data, [100, 0, 0, 0]);
  assert.deepEqual(commands.dome(1).data, [0x3f, 0x80, 0, 0]);
  assert.deepEqual(commands.dome(500).data, commands.dome(180).data);
  assert.deepEqual(commands.lights({ front: [1, 2, 3], projector: 9 }).data, [0, 0x87, 1, 2, 3, 9]);
  assert.deepEqual(commands.lights({ projector: 8, back: [5, 6, 7], logic: 4, front: [1, 2, 3] }).data, [0, 0xff, 1, 2, 3, 4, 5, 6, 7, 8]);
  // The same mask freer2 uses for these ten values.
  assert.deepEqual(commands.streamSensors(150).data, [0, 0x96, 0, 0, 0x07, 0xe0, 0x78]);
});

test('the queue keeps only the newest drive and puts stop first', () => {
  const q = new CommandQueue();
  [commands.sound(1), commands.drive(10, 0), commands.drive(20, 0), commands.drive(0, 0)].forEach((c) => q.add(c));
  assert.deepEqual(q.waiting.map((c) => [c.key, c.data[0]]), [['drive', 0], ['sound', 0]]);
  q.add(commands.drive(30, 0));
  assert.deepEqual(q.waiting.map((c) => [c.key, c.data[0]]), [['drive', 0], ['sound', 0], ['drive', 30]]);
});

test('the queue spaces commands and repeats a lost stop', () => {
  const q = new CommandQueue();
  q.add(commands.drive(0, 0));
  q.add(commands.sound(1));
  const first = q.next(0);
  assert.equal(q.next(0.3), null);
  const again = q.next(0.7);
  assert.equal(again.command, 0x07);
  assert.equal(q.acknowledge({ ...first, error: 0 }), false);
  assert.equal(q.acknowledge({ ...again, error: 0 }), true);
  assert.equal(q.next(0.75), null);
  assert.equal(q.next(0.9).device, 0x1a);
});

test('a lost stop is not revived over a newer drive', () => {
  const q = new CommandQueue();
  q.add(commands.drive(0, 0));
  q.next(0);
  q.add(commands.drive(50, 0));
  assert.equal(q.next(1).data[0], 50);
  assert.equal(q.waiting.length, 0);
});

test('catalog is consistent', () => {
  assert.equal(new Set(SOUNDS.map((s) => s.id)).size, SOUNDS.length);
  assert.equal(new Set(EMOTES.map((e) => e.id)).size, EMOTES.length);
  assert.equal(soundNamed(1915).title, 'Burnout');
  assert.equal(emoteNamed(12).title, 'Excited');
  assert.equal(modelOf('D2-55A2'), 'R2-D2');
  assert.equal(modelOf('BB-1234'), null);
  for (const [type, { start }] of Object.entries(STEP_TYPES)) assert.ok(!/undefined|NaN/.test(stepTitle({ type, ...start })));
});

test('geometry', () => {
  assert.equal(turnBetween(350, 10), 20);
  assert.equal(turnBetween(10, 350), -20);
  assert.equal(stickToDrive(1, 0).heading, 90);
  assert.equal(stickToDrive(0.05, 0).speed, 0);
  assert.equal(stickToDrive(0, 5).speed, 1);
  assert.deepEqual(simplify([point(0, 0), point(0.001, 1), point(0, 2), point(2, 2)], 0.05), [point(0, 0), point(0, 2), point(2, 2)]);
});

test('orders', () => {
  const cases = {
    'Go forward': ['go', 0], 'please stop going forward': ['stop'], 'Artoo, turn left': ['turn', -90], 'turn around': ['turn', 180], 'look to the right': ['look', 90],
    'come back': ['go', 180], 'Go left!': ['go', -90], left: ['go', -90], 'go to sleep': ['sleep'], 'volume up': ['volume', 0.2], 'stand up': ['stance', 'bipod'],
    'do a dance': ['dance'], spin: ['turn', 360], 'don’t move, freeze': ['stop'], 'look around': ['emote', 22],
  };
  for (const [text, [type, value]] of Object.entries(cases)) assert.deepEqual(parseOrder(text), { type, value }, text);
  for (const text of ['what is the weather', 'are you all right', '', '12']) assert.equal(parseOrder(text), null, text);
});

test('moods', () => {
  assert.equal(moodFor('Hello, little friend'), 'greeting');
  assert.equal(moodFor("I'm so sad today"), 'sad');
  assert.equal(moodFor('This is it'), 'neutral'); // "hi" inside "this" does not count
  assert.equal(moodFor('Where are we?'), 'curious');
  assert.match(moodCaption('sad'), /sad/);
});

test('a sudden loud moment startles once', () => {
  const r = new LoudnessReactor(0), hits = [];
  for (let i = 0; i < 600; i++) {
    const t = i / 10, reaction = r.feed(t >= 30 && t < 30.5 ? -15 : -40, t);
    if (reaction) hits.push([t, reaction]);
  }
  assert.deepEqual(hits, [[30, 'startled']]);
});

