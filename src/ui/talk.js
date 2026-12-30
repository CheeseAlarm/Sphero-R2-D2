import { button, h, note, setText } from './dom.js';
import { carryOut, describeOrder, moodCaption, moodFor, parseOrder, showMood } from '../core/language.js';

export function TalkScreen({ droid }) {
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  const log = h('div', { class: 'talk-log', role: 'log' });
  const hints = h('div', { class: 'panel' },
    h('h2', {}, 'Orders'), h('p', {}, 'Go forward. Turn left. Look right. Spin. Stop. Dance. Patrol. Louder. Stand up. Go to sleep.'),
    h('h2', {}, 'Chat'), h('p', {}, 'Say anything else and the droid reacts to the words it recognises.'),
    note(Recognition ? 'The microphone button uses your browser’s speech recognition, which may send audio to the browser’s maker. Typing stays on this device.'
      : 'To speak instead of type, use the microphone key on your keyboard.'));
  log.append(hints);
  const say = (text, who) => {
    const line = h('p', { class: `line ${who}` }, text);
    log.append(line);
    line.scrollIntoView({ block: 'end' });
  };

  const handle = (sentence) => {
    say(sentence, 'me');
    const order = parseOrder(sentence);
    // Longer sentences are conversation, even if they contain a word like "go".
    if (order && (order.type === 'stop' || sentence.trim().split(/\s+/).length <= 6)) {
      carryOut(droid, order);
      return say(describeOrder(order), 'droid');
    }
    const mood = moodFor(sentence);
    showMood(droid, mood);
    say(moodCaption(mood), 'droid');
  };

  const input = h('input', { type: 'text', placeholder: 'Say something', 'aria-label': 'Say something', autocomplete: 'off', enterkeyhint: 'send' });
  const problem = note('', { role: 'alert' });

  let ears = null, listening = false;
  const mic = Recognition && button('🎙️', () => (listening ? hush() : listen()), { 'aria-label': 'Listen', 'aria-pressed': false, class: 'mic' });
  const hush = () => {
    listening = false;
    ears?.abort();
    ears = null;
    mic?.setAttribute('aria-pressed', false);
    input.placeholder = 'Say something';
  };
  const listen = () => {
    setText(problem, '');
    listening = true;
    mic.setAttribute('aria-pressed', true);
    input.placeholder = 'Listening…';
    ears = new Recognition();
    ears.lang = 'en-US'; // orders are understood in English
    ears.interimResults = true;
    ears.continuous = true;
    let stopped = -1;
    ears.onresult = ({ results, resultIndex }) => {
      for (let i = resultIndex; i < results.length; i++) {
        const text = results[i][0].transcript.trim();
        // Don't wait for the end of the sentence to stop.
        if (parseOrder(text)?.type === 'stop' && stopped !== i) { stopped = i; droid.stop(); }
        if (results[i].isFinal) { input.placeholder = 'Listening…'; if (text) handle(text); } else input.placeholder = text;
      }
    };
    ears.onerror = ({ error }) => {
      if (error === 'no-speech' || error === 'aborted') return;
      setText(problem, error === 'not-allowed' ? 'The microphone is not allowed on this page.' : `Speech recognition failed (${error}). You can type instead.`);
      hush();
    };
    // Browsers end a session after a while. Start again until told otherwise.
    const mine = ears;
    ears.onend = () => { if (listening && ears === mine) setTimeout(() => { if (listening && ears === mine) listen(); }, 300); };
    try { ears.start(); } catch (error) { setText(problem, error.message); hush(); }
  };

  return {
    title: 'Talk',
    el: h('div', { class: 'screen narrow talk' }, log, problem,
      h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); const text = input.value.trim(); input.value = ''; if (text) handle(text); } },
        mic, input, h('button', { type: 'submit', class: 'primary' }, 'Send'))),
    leave: hush,
  };
}
