import { SOUND_TABLE } from './sound-table.js';

export const VOICES = Object.keys(SOUND_TABLE);
export const SOUNDS = Object.entries(SOUND_TABLE).flatMap(([voice, groups]) =>
  Object.entries(groups).flatMap(([group, sounds]) => sounds.map(([id, title]) => ({ id, title, group, voice }))));
const soundsById = new Map(SOUNDS.map((s) => [s.id, s]));
export const soundNamed = (id) => soundsById.get(id);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
export const randomSound = (group) => pick(SOUNDS.filter((s) => s.voice === 'R2-D2' && s.group === group)).id;

// Performances stored in the droid: movement, light and sound together. [number, title, icon]
const EMOTE_TABLE = {
  Performances: [
    [7, 'Alarm', '🚨'], [8, 'Angry', '😠'], [9, 'Attention', '❗'], [10, 'Frustrated', '😤'], [11, 'Drive', '🏎️'], [12, 'Excited', '🤩'],
    [13, 'Search', '🔎'], [14, 'Short circuit', '⚡'], [15, 'Laugh', '😂'], [16, 'No', '👎'], [17, 'Retreat', '🏃'], [18, 'Fiery', '🔥'],
    [19, 'Understood', '👌'], [21, 'Yes', '👍'], [22, 'Scan', '📡'], [24, 'Surprised', '😮'],
  ],
  Reactions: [
    [31, 'Angry', '😠'], [32, 'Anxious', '😰'], [33, 'Bow', '🙇'], [34, 'Concern', '😟'], [35, 'Curious', '🧐'], [36, 'Double take', '👀'],
    [37, 'Excited', '🤩'], [38, 'Fiery', '🔥'], [39, 'Frustrated', '😤'], [40, 'Happy', '😊'], [41, 'Jittery', '🫨'], [42, 'Laugh', '😂'],
    [43, 'Long shake', '↔️'], [44, 'No', '👎'], [45, 'Ominous', '🌑'], [46, 'Relieved', '😌'], [47, 'Sad', '😢'], [48, 'Scared', '😱'],
    [49, 'Shake', '↔️'], [50, 'Surprised', '😮'], [51, 'Taunting', '😜'], [52, 'Whisper', '🤫'], [53, 'Yelling', '📢'], [54, 'Yoo-hoo', '👋'],
  ],
  Idle: [[25, 'Idle 1', '💤'], [26, 'Idle 2', '💤'], [27, 'Idle 3', '💤'], [55, 'Motor', '⚙️']],
  'On the charger': [0, 1, 2, 3, 4, 5, 6].map((id) => [id, `Charger ${id + 1}`, '🔋']),
};
export const EMOTES = Object.entries(EMOTE_TABLE).flatMap(([group, list]) => list.map(([id, title, icon]) => ({ id, title, icon, group })));
const emotesById = new Map(EMOTES.map((e) => [e.id, e]));
export const emoteNamed = (id) => emotesById.get(id);

/** Droids advertise as, for example, "D2-1A2B". */
export const MODELS = { 'D2-': 'R2-D2', 'Q5-': 'R2-Q5' };
export const modelOf = (name = '') => MODELS[name.slice(0, 3)] ?? null;
