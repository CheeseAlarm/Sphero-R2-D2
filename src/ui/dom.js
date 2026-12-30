/** Makes an element. Properties starting with "on" are listeners, the rest are attributes; null and false are left out. */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'value') el.value = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

/** Changes text only when it differs, so ten updates a second cost nothing. */
export const setText = (el, text) => { if (el.textContent !== String(text)) el.textContent = text; };

export const button = (label, onclick, props = {}) => h('button', { type: 'button', onclick, ...props }, label);

export function slider({ label, value, min, max, step = 'any', format = String, oninput }) {
  const output = h('output', {}, format(value));
  const input = h('input', { type: 'range', min, max, step, oninput: () => { setText(output, format(Number(input.value))); oninput(Number(input.value)); } });
  input.value = value;
  const el = h('label', { class: 'slider' }, h('span', {}, label), output, input);
  /** Shows a value that changed elsewhere, unless the user is holding the slider. */
  el.show = (v) => {
    if (input.matches(':active') || Number(input.value) === v) return;
    input.value = v;
    setText(output, format(v));
  };
  return el;
}

export function toggle(label, checked, onchange) {
  const input = h('input', { type: 'checkbox', role: 'switch', onchange: () => onchange(input.checked) });
  input.checked = checked;
  const el = h('label', { class: 'toggle' }, h('span', {}, label), input);
  el.show = (v) => { input.checked = v; };
  return el;
}

export function choices(label, options, selected, onchange) {
  const name = `c${Math.random().toString(36).slice(2)}`;
  return h('fieldset', { class: 'choices' }, h('legend', { class: 'hidden' }, label), options.map(([value, text]) => {
    const input = h('input', { type: 'radio', name, onchange: () => onchange(value) });
    input.checked = value === selected;
    return h('label', {}, input, h('span', {}, text));
  }));
}

export const panel = (title, ...children) => h('section', { class: 'panel' }, title && h('h2', {}, title), ...children);
export const note = (text, props = {}) => h('p', { class: 'note', ...props }, text);

/** A line that says why the last activity ended. */
export function noticeLine(droid) {
  const el = note('', { role: 'status' });
  return { el, update: () => setText(el, (!droid.activity && droid.notice) || '') };
}

/** Follows one finger or the mouse on an element. Calls move(x, y) in element coordinates, then end(). */
export function track(el, { start, move, end }) {
  let id = null;
  const at = (e) => { const box = el.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
  el.addEventListener('pointerdown', (e) => {
    if (id != null || e.button) return;
    e.preventDefault();
    id = e.pointerId;
    el.setPointerCapture(id);
    start?.(...at(e));
    move?.(...at(e));
  });
  el.addEventListener('pointermove', (e) => { if (e.pointerId === id) move?.(...at(e)); });
  // The system can cancel a touch; the droid must get the release either way.
  const finish = (e) => { if (e.pointerId === id) { id = null; end?.(); } };
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, finish);
}

/** A canvas that stays sharp and redraws at its real size. */
export function sharpCanvas(props) {
  const el = h('canvas', props);
  const draw = (paint) => {
    const { clientWidth: w, clientHeight: hgt } = el, ratio = window.devicePixelRatio || 1;
    if (!w || !hgt) return;
    if (el.width !== Math.round(w * ratio) || el.height !== Math.round(hgt * ratio)) [el.width, el.height] = [Math.round(w * ratio), Math.round(hgt * ratio)];
    const g = el.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, hgt);
    paint(g, w, hgt);
  };
  return { el, draw };
}

export const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
