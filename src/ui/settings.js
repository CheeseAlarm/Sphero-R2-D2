import { button, h, note, panel, setText, slider, toggle } from './dom.js';
import { STEP_TYPES } from '../core/activities.js';
import { readBackup } from '../store.js';

const percent = (v) => `${Math.round(v * 100)}%`;

export function SettingsScreen({ droid, prefs, savePrefs, store, set, disconnect, sleep }) {
  const s = droid.settings;
  const facts = ['Name', 'Model', 'Firmware', 'Battery'].map((title) => { const dd = h('dd'); return [h('div', {}, h('dt', {}, title), dd), dd]; });
  const connected = h('div', { class: 'stack' }, h('dl', { class: 'facts' }, facts.map(([el]) => el)),
    h('div', { class: 'row' }, button('Sleep and disconnect', sleep), button('Disconnect', disconnect)));
  const offline = note('Not connected.');

  const timing = slider({ label: 'Speed at full power', value: s.fullSpeed, min: 0.3, max: 2, step: 0.05, format: (v) => `${v.toFixed(2)} m/s`, oninput: (v) => set('fullSpeed', v) });
  const timingNote = note('');
  const showTiming = () => {
    timing.hidden = s.useSensors;
    setText(timingNote, s.useSensors ? 'Turn this off if routes come out the wrong shape. The app then works by timing.'
      : 'Drive 1 m with Straight line. If the droid stops short, lower this value. If it goes too far, raise it.');
  };
  showTiming();

  const message = note('', { role: 'status' });
  const picker = h('input', {
    type: 'file', accept: 'application/json,.json', hidden: true, onchange: async () => {
      const [file] = picker.files;
      picker.value = '';
      if (!file) return;
      try {
        const backup = readBackup(await file.text(), STEP_TYPES);
        for (const [key, items] of Object.entries(backup)) items.forEach((item) => store.put(key, item));
        setText(message, `Imported ${backup.routes.length} routes, ${backup.routines.length} routines and ${backup.films.length} films.`);
      } catch (error) { setText(message, `That file could not be imported. ${error.message}`); }
    },
  });
  const backUp = () => {
    const { routes, routines, films } = store.data;
    const url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'astro-remote', routes, routines, films }, null, 1)], { type: 'application/json' }));
    h('a', { href: url, download: 'astro-remote-backup.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  };

  return {
    title: 'Settings',
    el: h('div', { class: 'screen narrow stack' },
      panel('Droid', connected, offline),
      panel('Driving',
        slider({ label: 'Top speed', value: s.speedLimit, min: 0.1, max: 1, step: 0.05, format: percent, oninput: (v) => set('speedLimit', v) }),
        toggle('Steer by tilting', prefs.tilt, (v) => { prefs.tilt = v; savePrefs(); }),
        toggle('Left-handed layout', prefs.leftHanded, (v) => { prefs.leftHanded = v; savePrefs(); }),
        note('On a computer, drive with the arrow keys or WASD. The space bar stops the droid.')),
      panel('Behavior',
        slider({ label: 'Volume', value: s.volume, min: 0, max: 1, step: 0.05, format: percent, oninput: (v) => set('volume', v) }),
        slider({ label: 'Bump sensitivity', value: s.bumpSensitivity, min: 0, max: 1, step: 0.05, format: percent, oninput: (v) => set('bumpSensitivity', v) }),
        toggle('Fidget when idle', s.idleAnimations, (v) => set('idleAnimations', v))),
      panel('Routes', toggle('Steer with position sensors', s.useSensors, (v) => { set('useSensors', v); showTiming(); }), timing, timingNote),
      panel('Your routes, routines and films', note('They are kept in this browser only.'), h('div', { class: 'row' }, button('Save a backup', backUp), button('Import a backup', () => picker.click())), picker, message),
      panel('About', h('p', {}, 'Free and in the public domain (CC0). No payments, ads, accounts or tracking. ',
        h('a', { href: 'https://github.com/CheeseAlarm/Sphero-R2-D2' }, 'Source code')),
      note('An independent project, not made or endorsed by Sphero, Lucasfilm or Disney. Product names belong to their owners and are used only to say which droids work with it.'))),
    update() {
      connected.hidden = !droid.connected;
      offline.hidden = droid.connected;
      [droid.name, droid.model, droid.firmware ?? 'Reading…', droid.volts ? `${droid.volts.toFixed(2)} V${droid.power ? `, ${droid.power.toLowerCase()}` : ''}` : 'Reading…'].forEach((v, i) => setText(facts[i][1], v));
      if (store.problem) setText(message, `This browser is not saving your changes: ${store.problem}`);
    },
  };
}
