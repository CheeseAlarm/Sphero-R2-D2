import { button, h, note, panel, setText } from './dom.js';
import { isSupported } from '../bluetooth.js';

const isApple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function ConnectScreen({ bluetooth, startDemo }) {
  const status = h('p', { role: 'status' });
  const connect = button('Connect my droid', () => bluetooth.choose(), { class: 'primary big' });
  const everything = button('Show every Bluetooth device', () => bluetooth.choose({ everything: true }));
  const missing = h('div', { class: 'stack' },
    note('Droid not in the list? Its name starts with D2- or Q5-. It is hidden while another phone, tablet or computer is connected to it, or while it sleeps. Disconnect it there, set it on its charger until its lights come on, and look again.'),
    isApple && note('On iPhone and iPad, also check that Settings > Privacy & Security > Bluetooth is on for this browser. On a child’s device, Screen Time restrictions can block that.'),
    everything);
  const steps = h('pre', { class: 'log' });
  const details = h('details', {}, h('summary', {}, 'Connection details'), steps);
  const cancel = button('Cancel', () => bluetooth.disconnect());

  const copied = note('');
  const copy = button('Copy this page’s address', async () => {
    try {
      await navigator.clipboard.writeText(location.href.split('#')[0]);
      setText(copied, 'Copied. Paste it into Bluefy’s address bar.');
    } catch { setText(copied, location.href.split('#')[0]); }
  });
  const unsupported = !isSupported() && panel('This browser can’t use Bluetooth',
    isApple
      ? h('p', {}, 'Apple doesn’t let Safari or Chrome on iPhone and iPad connect web pages to Bluetooth devices. The free ',
        h('a', { href: 'https://apps.apple.com/app/id1492822055' }, 'Bluefy browser'), ' does. Install it, then open this page there.')
      : h('p', {}, window.isSecureContext ? 'Open this page in Chrome or Edge on Android, Windows, Mac or ChromeOS.' : 'Bluetooth only works when the page is opened over https.'),
    isApple && copy, copied);

  return {
    title: 'Connect',
    el: h('div', { class: 'screen narrow connect' },
      h('img', { src: 'icon.svg', alt: '', width: 88, height: 88 }),
      h('h1', {}, 'Connect your droid'),
      h('p', {}, 'For Sphero’s R2-D2 and R2-Q5. Set the droid on its charger for a moment to wake it, then keep it close.'),
      unsupported || h('div', { class: 'stack' }, connect, status, cancel, missing, details),
      h('div', { class: 'stack' }, button('Try demo mode', startDemo, { class: unsupported ? 'primary big' : '' }), note('Demo mode simulates a droid, so you can look around without one.'))),
    update() {
      const busy = bluetooth.state !== 'idle';
      connect.hidden = busy;
      cancel.hidden = !busy;
      missing.hidden = busy || !(bluetooth.nothingChosen || bluetooth.problem);
      details.hidden = !bluetooth.log.length;
      setText(steps, bluetooth.log.join('\n'));
      setText(status, bluetooth.problem ?? { connecting: `Connecting to ${bluetooth.name}…`, reconnecting: `Lost ${bluetooth.name}. Trying to get it back…` }[bluetooth.state] ?? '');
    },
  };
}
