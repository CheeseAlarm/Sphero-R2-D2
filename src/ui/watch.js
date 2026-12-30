import { button, h, note, panel, setText, slider, toggle } from './dom.js';
import { emoteButton } from './drive.js';
import { measureLoudness } from './sensors.js';
import { LoudnessReactor, WatchActivity } from '../core/activities.js';
import { emoteNamed, pick } from '../core/catalog.js';
import { newId } from '../store.js';

const REACTIONS = [40, 37, 42, 50, 48, 47, 31, 35, 34, 51, 44, 54];
const clock = (t) => `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, '0')}:${String(Math.floor(t) % 60).padStart(2, '0')}`;

export function WatchScreen({ droid, store }) {
  const running = () => (droid.activity instanceof WatchActivity ? droid.activity : null);
  const newFilm = () => ({ id: newId(), name: '', cues: [] });
  // Coming back while a film is running picks it up again.
  let film = store.data.films.find((f) => f.id === running()?.filmId) ?? newFilm();
  let record = true, gap = 20, stopEars = null, wantsEars = false, left = false;

  const keep = () => { if (film.cues.length) store.put('films', { ...film, name: film.name || 'Untitled film' }); };
  const setCues = (cues) => {
    const watch = running();
    if (watch) watch.cues = cues;
    film.cues = cues;
    if (cues.length) keep(); else store.remove('films', film.id);
    showCues();
  };

  const name = h('input', { type: 'text', placeholder: 'Film name', 'aria-label': 'Film name', maxlength: 80, value: film.name, oninput: () => { film.name = name.value.trim(); keep(); } });
  const saved = h('div', { class: 'stack' }), cueList = h('div', { class: 'stack' });
  const showSaved = () => saved.replaceChildren(...store.data.films.map((f) => h('div', { class: 'row item' },
    button(`${f.name} (${f.cues.length})`, () => open(f), { class: 'grow' }), button('Delete', () => { store.remove('films', f.id); if (f.id === film.id) open(newFilm()); showSaved(); }))));
  const open = (f) => { film = { ...f }; name.value = film.name; showCues(); };
  const showCues = () => cueList.replaceChildren(...(film.cues.length ? film.cues.map((cue) => h('div', { class: 'row item' },
    h('span', { class: 'grow' }, `${clock(cue.time)}  ${emoteNamed(cue.emote)?.title ?? 'Reaction'}`), button('Delete', () => setCues(film.cues.filter((c) => c !== cue)))))
    : [note('None yet.')]));
  showSaved(); showCues();

  const start = button('Start with the film', () => {
    const watch = new WatchActivity(film.cues);
    watch.filmId = film.id;
    droid.start(watch);
    watch.play();
    keep();
  }, { class: 'primary big' });
  const time = h('span', { class: 'clock' }), play = button('Pause', () => { const w = running(); if (w?.playing) w.pause(); else w?.play(); }, { class: 'primary' });
  const player = h('div', { class: 'stack' },
    h('div', { class: 'row' }, time, play, button('Finish', () => droid.stop())),
    h('div', { class: 'row' }, [-60, -5, 5, 60].map((jump) => button(`${jump > 0 ? '+' : '−'}${Math.abs(jump)} s`, () => { const w = running(); w?.seek(w.time + jump); }, { class: 'grow' }))));

  const problem = note('', { role: 'alert' });
  const ears = toggle('React to the soundtrack', false, async (on) => {
    wantsEars = on;
    setText(problem, '');
    stopEars?.();
    stopEars = null;
    if (!on) return;
    const reactor = new LoudnessReactor(performance.now() / 1000);
    try {
      const stop = await measureLoudness((level) => {
        const watch = running();
        const reaction = watch?.playing && reactor.feed(level, performance.now() / 1000, gap);
        if (reaction) watch.react(pick(LoudnessReactor.REACTIONS[reaction]));
      });
      if (!wantsEars || left) stop(); else stopEars = stop;
    } catch (error) {
      wantsEars = false;
      ears.show(false);
      setText(problem, `The microphone can’t be used: ${error.message}`);
    }
  });
  const tiles = h('fieldset', { class: 'tiles bare' }, REACTIONS.map((id) => emoteButton(emoteNamed(id), () => {
    const watch = running();
    if (!watch) return;
    watch.react(id, record);
    if (record) setCues(watch.cues);
  })));
  const library = panel('Your films', saved, button('New film', () => open(newFilm())));

  return {
    title: 'Watch with me',
    el: h('div', { class: 'screen split' },
      h('div', { class: 'stack' },
        panel(null, name, start, player, note('Press start at the same moment as the film. Use the jump buttons if they drift apart.')),
        panel('React now', tiles, toggle('Remember my reactions', record, (v) => { record = v; }), note('Remembered reactions play again at the same moment next time.')),
        panel(null, ears, slider({ label: 'At most every', value: gap, min: 8, max: 90, step: 1, format: (v) => `${v} s`, oninput: (v) => { gap = v; } }), problem,
          note('Listens for loud and quiet moments. Sound is measured on this device, and never recorded or sent.'))),
      h('div', { class: 'stack' }, library, panel('Reactions in this film', cueList))),
    update() {
      const watch = running();
      start.hidden = Boolean(watch);
      player.hidden = !watch;
      tiles.disabled = !watch;
      if (library.hidden !== Boolean(watch)) { library.hidden = Boolean(watch); showSaved(); }
      if (!watch) return;
      setText(time, clock(watch.time));
      setText(play, watch.playing ? 'Pause' : 'Play');
    },
    leave() { left = true; stopEars?.(); },
  };
}
