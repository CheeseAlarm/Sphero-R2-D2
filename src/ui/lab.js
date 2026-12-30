import { button, choices, h, note, noticeLine, panel, setText, slider, toggle } from './dom.js';
import { emoteGrid, lightsEditor, soundBoard } from './reactions.js';
import { RoutineActivity, STEP_TYPES, stepTitle } from '../core/activities.js';
import { BIPOD, TRIPOD } from '../core/commands.js';
import { newId } from '../store.js';

export function LabScreen({ droid, store, go }) {
  const notice = noticeLine(droid);
  const list = h('div', { class: 'stack' });
  const show = () => list.replaceChildren(...store.data.routines.map((r) => h('div', { class: 'row item' },
    h('a', { href: `#lab/${encodeURIComponent(r.id)}`, class: 'grow' }, h('strong', {}, r.name), h('small', {}, `${r.steps.length} steps`)),
    button('Play', () => droid.start(new RoutineActivity(r, { heading: droid.heading }))))));
  show();
  return {
    title: 'Lab',
    el: h('div', { class: 'screen narrow stack' },
      note('Combine moves, sounds, lights and performances into your own routines.'),
      panel(null, list, button('New routine', () => {
        const routine = { id: newId(), name: `Routine ${store.data.routines.length + 1}`, steps: [] };
        store.put('routines', routine);
        go(`lab/${routine.id}`);
      })),
      notice.el),
    update: notice.update,
  };
}

export function RoutineScreen({ droid, store, go }, id) {
  const routine = structuredClone(store.data.routines.find((r) => r.id === id) ?? null);
  if (!routine) return { title: 'Lab', el: h('div', { class: 'screen narrow stack' }, note('This routine no longer exists.')), update: () => {} };
  const save = () => store.put('routines', routine);
  const playing = () => (droid.activity instanceof RoutineActivity && droid.activity.routineId === id ? droid.activity : null);
  let loops = false;

  const list = h('ol', { class: 'steps' });
  const move = (i, by) => { const [s] = routine.steps.splice(i, 1); routine.steps.splice(i + by, 0, s); save(); show(); };
  const show = () => list.replaceChildren(...routine.steps.map((step, i) => h('li', { class: 'row item' },
    button(stepTitle(step), () => edit(i), { class: 'grow' }),
    button('↑', () => move(i, -1), { 'aria-label': 'Move up', disabled: i === 0 }),
    button('↓', () => move(i, 1), { 'aria-label': 'Move down', disabled: i === routine.steps.length - 1 }),
    button('✕', () => { routine.steps.splice(i, 1); save(); show(); }, { 'aria-label': 'Delete step' }))));

  const editor = h('dialog', { class: 'sheet tall' });
  const edit = (i) => {
    const step = routine.steps[i], type = STEP_TYPES[step.type];
    const title = h('h2', {}, stepTitle(step));
    const change = (values) => { Object.assign(step, values); save(); setText(title, stepTitle(step)); show(); };
    const content = step.type === 'emote' ? emoteGrid((e) => change({ id: e }))
      : step.type === 'sound' ? soundBoard(droid, (s) => change({ id: s }))
      : step.type === 'lights' ? lightsEditor(step, (l) => { change(l); droid.setLights(l); })
      : step.type === 'stance' ? choices('Stance', [[TRIPOD, 'Three legs'], [BIPOD, 'Two legs']], step.stance, (stance) => change({ stance }))
      : h('div', { class: 'stack' }, type.fields.map(([key, label, unit, min, max, increment]) =>
        slider({ label, value: step[key], min, max, step: increment, format: (v) => `${increment < 1 ? v.toFixed(1) : v} ${unit}`, oninput: (v) => change({ [key]: v }) })),
      step.type === 'drive' && note('Directions are measured from the way the droid faces when the routine starts. 90° is to its right.'));
    editor.replaceChildren(h('div', { class: 'row' }, title, button('Done', () => editor.close(), { class: 'primary' })), h('div', { class: 'scroll' }, content));
    editor.showModal();
  };

  const name = h('input', { type: 'text', value: routine.name, 'aria-label': 'Routine name', maxlength: 60, oninput: () => { routine.name = name.value.trim() || 'Routine'; save(); } });
  const play = button('Play', () => (playing() ? droid.stop() : droid.start(new RoutineActivity(routine, { heading: droid.heading, loops }))), { class: 'primary grow' });
  const notice = noticeLine(droid);
  show();
  return {
    title: 'Edit routine',
    el: h('div', { class: 'screen split' },
      h('div', { class: 'stack' }, panel(null, name, list), h('div', { class: 'row' }, play), toggle('Repeat until stopped', false, (v) => { loops = v; }), notice.el),
      h('div', { class: 'stack' },
        panel('Add a step', h('div', { class: 'chips' }, Object.entries(STEP_TYPES).map(([type, { label, start }]) => button(label, () => {
          routine.steps.push({ type, ...structuredClone(start) });
          save(); show(); edit(routine.steps.length - 1);
        })))),
        button('Delete this routine', () => { if (playing()) droid.stop(); store.remove('routines', id); go('lab'); }, { class: 'danger' })),
      editor),
    update() {
      const active = playing();
      play.disabled = !routine.steps.length;
      setText(play, active ? 'Stop' : 'Play');
      [...list.children].forEach((li, i) => li.classList.toggle('now', active?.index === i));
      notice.update();
    },
  };
}
