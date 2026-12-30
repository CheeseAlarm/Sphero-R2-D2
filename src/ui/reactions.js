import { button, choices, h, note, panel, slider } from './dom.js';
import { emoteButton } from './drive.js';
import { EMOTES, SOUNDS, VOICES, pick } from '../core/catalog.js';

export function emoteGrid(onpick) {
  return h('div', { class: 'stack' }, Object.entries(Object.groupBy?.(EMOTES, (e) => e.group) ?? groupBy(EMOTES, 'group')).map(([group, list]) =>
    panel(group, h('div', { class: 'tiles' }, list.map((e) => emoteButton(e, onpick))))));
}

function groupBy(list, key) {
  const groups = {};
  for (const item of list) (groups[item[key]] ??= []).push(item);
  return groups;
}

export function soundBoard(droid, onpick = () => {}) {
  let voice = VOICES[0], search = '';
  const results = h('div', { class: 'stack' });
  const matching = () => SOUNDS.filter((s) => s.voice === voice && s.title.toLowerCase().includes(search));
  const choose = (sound) => { droid.play(sound.id); onpick(sound.id); };
  const show = () => {
    const groups = Object.entries(groupBy(matching(), 'group'));
    results.replaceChildren(...groups.map(([group, sounds]) =>
      h('details', { class: 'panel', open: Boolean(search) || groups.length === 1 }, h('summary', {}, `${group} (${sounds.length})`),
        h('div', { class: 'chips' }, sounds.map((s) => button(s.title, () => choose(s)))))));
    if (!groups.length) results.replaceChildren(note('No sound has that name.'));
  };
  show();
  return h('div', { class: 'stack' },
    choices('Voice', VOICES.map((v) => [v, v]), voice, (v) => { voice = v; show(); }),
    h('input', { type: 'search', placeholder: 'Search sounds', 'aria-label': 'Search sounds', oninput: (e) => { search = e.target.value.trim().toLowerCase(); show(); } }),
    h('div', { class: 'row' }, button('Surprise me', () => { const all = matching(); if (all.length) choose(pick(all)); }), button('Silence', () => droid.stopSound())),
    note('All sounds are stored in the droid and play from its speaker.'),
    results);
}

const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const fromHex = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function lightsEditor(lights, onchange) {
  const colorField = (label, key) => h('label', { class: 'toggle' }, h('span', {}, label),
    h('input', { type: 'color', value: toHex(lights[key] ?? [0, 0, 0]), oninput: (e) => { lights[key] = fromHex(e.target.value); onchange(lights); } }));
  const level = (label, key) => slider({ label, value: lights[key] ?? 0, min: 0, max: 255, step: 1, format: (v) => `${Math.round(v / 2.55)}%`, oninput: (v) => { lights[key] = v; onchange(lights); } });
  return h('div', { class: 'stack' }, colorField('Front light', 'front'), colorField('Back light', 'back'), level('Dome displays', 'logic'), level('Projector', 'projector'));
}

export function ReactionsScreen({ droid }) {
  const page = h('div');
  const lights = { front: [0, 60, 255], back: [0, 0, 0], logic: 128, projector: 0 };
  const lightsPage = () => {
    const el = panel('Lights', lightsEditor(lights, (l) => droid.setLights(l)),
      h('div', { class: 'row' },
        button('All off', () => { Object.assign(lights, { front: [0, 0, 0], back: [0, 0, 0], logic: 0, projector: 0 }); droid.setLights(lights); el.replaceWith(lightsPage()); }),
        button('Automatic', () => droid.resumeAutomaticLights())));
    return el;
  };
  const pages = { perform: () => emoteGrid((id) => droid.perform(id)), sounds: () => soundBoard(droid), lights: lightsPage };
  const show = (name) => page.replaceChildren(pages[name]());
  show('perform');
  return {
    title: 'Reactions',
    el: h('div', { class: 'screen stack' }, choices('Show', [['perform', 'Perform'], ['sounds', 'Sounds'], ['lights', 'Lights']], 'perform', show), page),
  };
}
