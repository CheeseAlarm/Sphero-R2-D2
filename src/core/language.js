import { emoteNamed, pick, randomSound } from './catalog.js';
import { BIPOD, TRIPOD } from './commands.js';
import { PatrolActivity, RoutineActivity } from './activities.js';
import { clamp } from './geometry.js';

/**
 * Finds the order in a spoken or typed sentence, or returns null.
 * Orders are { type, value }. Directions are in degrees relative to where the droid faces now.
 */
export function parseOrder(sentence) {
  const text = ` ${(sentence.toLowerCase().replace(/['’]/g, '').match(/\p{L}+/gu) ?? []).join(' ')} `;
  const has = (...words) => words.some((w) => text.includes(` ${w} `));
  const order = (type, value) => ({ type, value });

  // Safety first: any mention of stopping wins.
  if (has('stop', 'halt', 'freeze', 'whoa', 'hold it')) return order('stop');
  if (has('sleep', 'shut down', 'power down')) return order('sleep');
  if (has('patrol', 'explore', 'wander')) return order('patrol');
  if (has('dance')) return order('dance');
  if (has('louder', 'volume up', 'speak up', 'turn up')) return order('volume', 0.2);
  if (has('quieter', 'quiet', 'hush', 'volume down', 'turn down')) return order('volume', -0.2);
  if (has('two legs', 'stand up')) return order('stance', BIPOD);
  if (has('three legs', 'third leg')) return order('stance', TRIPOD);
  if (has('waddle', 'walk')) return order('waddle');

  const side = has('left') ? -90 : has('right') ? 90 : null;
  if (has('look around', 'scan')) return order('emote', 22);
  if (has('look', 'head', 'dome')) return order('look', side ?? (has('behind', 'back') ? 180 : 0));
  if (has('spin')) return order('turn', 360);
  if (has('turn around')) return order('turn', 180);
  if (has('turn', 'rotate') && side) return order('turn', side);
  if (!has('home')) {
    const moving = has('go', 'drive', 'move', 'roll');
    if (side && (moving || text.trim().split(' ').length <= 2)) return order('go', side);
    if (has('backward', 'backwards', 'reverse', 'go back', 'come back', 'come here', 'back up', 'move back', 'drive back')) return order('go', 180);
    if (moving || has('forward', 'forwards')) return order('go', 0);
  }
  for (const [words, id] of [[['search', 'find'], 13], [['laugh'], 15], [['alarm', 'danger'], 7], [['bow'], 33]]) if (has(...words)) return order('emote', id);
  if (has('speak', 'talk', 'beep', 'whistle', 'sing')) return order('sound');
  return null;
}

const side = (d, names) => (d === 0 ? names[0] : Math.abs(d) === 180 ? names[1] : d < 0 ? 'left' : 'right');
export function describeOrder({ type, value }) {
  switch (type) {
    case 'stop': return 'Stopping';
    case 'sleep': return 'Going to sleep';
    case 'patrol': return 'Starting a patrol';
    case 'dance': return 'Dancing';
    case 'volume': return value > 0 ? 'Volume up' : 'Volume down';
    case 'stance': return `Standing on ${value === TRIPOD ? 'three' : 'two'} legs`;
    case 'waddle': return 'Waddling';
    case 'look': return `Looking ${side(value, ['ahead', 'back'])}`;
    case 'turn': return Math.abs(value) === 90 ? `Turning ${value < 0 ? 'left' : 'right'}` : value === 360 ? 'Spinning' : 'Turning around';
    case 'go': return `Driving ${side(value, ['forward', 'back'])}`;
    case 'emote': return emoteNamed(value).title;
    default: return 'Speaking';
  }
}

export function carryOut(droid, order) {
  const { type, value } = order;
  const run = (...steps) => droid.start(new RoutineActivity({ name: describeOrder(order), steps }, { heading: droid.heading }));
  switch (type) {
    case 'stop': return droid.stop();
    case 'sleep': return droid.sleep();
    case 'patrol': return droid.start(new PatrolActivity({ speed: 0.35 }));
    case 'dance': return run({ type: 'sound', id: randomSound('Excited') }, { type: 'spin', degrees: 360, seconds: 1.2 },
      { type: 'spin', degrees: -360, seconds: 1.2 }, { type: 'waddle', seconds: 2.5 }, { type: 'stance', stance: TRIPOD });
    case 'volume': return droid.set('volume', clamp(droid.settings.volume + value, 0, 1));
    case 'stance': droid.stop(); return droid.setStance(value);
    case 'waddle': return run({ type: 'waddle', seconds: 4 });
    case 'look': return droid.turnDome(value);
    case 'turn': return run({ type: 'spin', degrees: value, seconds: (Math.abs(value) / 360) * 1.2 });
    case 'go': return run({ type: 'drive', speed: 35, heading: value, seconds: 1.5 });
    case 'emote': return droid.perform(value);
    default: return droid.play(randomSound('Chatty'));
  }
}

// Moods, checked in this order: words that trigger each, performances that show it, and a caption for the beeps.
const MOODS = {
  greeting: [['hello', 'hi', 'hey', 'greetings', 'good morning', 'good evening', 'bye', 'goodbye', 'goodnight'], [54, 9], 'Dweet-doo! (hello)'],
  sad: [['not happy', 'sad', 'sorry', 'miss', 'lonely', 'cry', 'died', 'lost'], [47], 'Ooooh… (sad)'],
  scared: [['scared', 'scary', 'monster', 'ghost', 'afraid', 'careful', 'run'], [48, 32], 'WAAAH! (alarmed)'],
  angry: [['hate', 'stupid', 'bad', 'shut up', 'ugly', 'useless', 'scrap', 'junk'], [8, 31, 39], 'BRRZT! (offended)'],
  amused: [['joke', 'funny', 'haha', 'lol', 'silly'], [15, 42], 'Wah-wah-wah! (laughing)'],
  excited: [['amazing', 'awesome', 'wow', 'adventure', 'win', 'won', 'lets go', 'party'], [12, 37], 'Bee-doo-WEEP! (excited)'],
  happy: [['love', 'good', 'great', 'nice', 'thanks', 'thank you', 'friend', 'happy', 'cute', 'best'], [40], 'Bweep-boop! (pleased)'],
  disagree: [['wrong', 'never', 'vegetables', 'bath', 'bedtime'], [16, 44], 'Bzzt. (no)'],
  agree: [['are you', 'do you', 'can you', 'will you', 'right', 'okay', 'ok', 'ready'], [21, 19], 'Beep-beep! (yes)'],
  curious: [['what', 'why', 'where', 'who', 'how', 'when', 'which'], [35, 13], 'Bwoo? (curious)'],
  neutral: [[], [], 'Boop bip bwee. (chatting)'],
};

export function moodFor(sentence) {
  const text = ` ${(sentence.toLowerCase().replace(/['’]/g, '').match(/\p{L}+/gu) ?? []).join(' ')} `;
  for (const [mood, [words]] of Object.entries(MOODS)) if (words.some((w) => text.includes(` ${w} `))) return mood;
  return sentence.includes('?') ? 'curious' : 'neutral';
}
export const moodCaption = (mood) => MOODS[mood][2];
export function showMood(droid, mood) {
  const emotes = MOODS[mood][1];
  if (emotes.length) droid.perform(pick(emotes));
  else droid.play(randomSound('Chatty'));
}
