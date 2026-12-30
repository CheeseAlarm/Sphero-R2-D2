import { Droid } from './core/droid.js';
import { SimulatedDroid } from './core/simulator.js';
import { EXAMPLE_ROUTINES } from './core/activities.js';
import { Bluetooth } from './bluetooth.js';
import { Store } from './store.js';
import { h, setText } from './ui/dom.js';
import { ConnectScreen } from './ui/connect.js';
import { DriveScreen } from './ui/drive.js';
import { ReactionsScreen } from './ui/reactions.js';
import { ModesScreen, PatrolScreen, RouteScreen, StraightScreen } from './ui/modes.js';
import { WatchScreen } from './ui/watch.js';
import { TalkScreen } from './ui/talk.js';
import { ExploreScreen } from './ui/explore.js';
import { LabScreen, RoutineScreen } from './ui/lab.js';
import { SettingsScreen } from './ui/settings.js';

const store = new Store({ settings: {}, prefs: { tilt: false, leftHanded: false, mapWidth: 2 }, routes: [], routines: EXAMPLE_ROUTINES, films: [] });
const droid = new Droid(store.data.settings);
const bluetooth = new Bluetooth();
let simulator = null;

const seconds = () => performance.now() / 1000;
const endDemo = () => {
  if (!simulator) return;
  simulator = null;
  droid.detach();
};

const app = {
  droid, bluetooth, store,
  prefs: store.data.prefs,
  savePrefs: () => store.save('prefs'),
  set(name, value) {
    droid.set(name, value);
    store.data.settings = droid.settings;
    store.save('settings');
  },
  go: (hash) => { location.hash = hash; },
  startDemo() {
    simulator = new SimulatedDroid(seconds());
    droid.attach(simulator, 'Demo droid', 'R2-D2');
    route();
  },
  disconnect() {
    if (simulator) endDemo();
    else {
      droid.stop();
      droid.tick(seconds()); // sends the stop before letting go
      setTimeout(() => bluetooth.disconnect(), 300);
    }
    route();
  },
  /** Lets the message arrive before letting go. */
  sleep() {
    droid.sleep();
    setTimeout(app.disconnect, 1500);
  },
};

bluetooth.onReady = (link, name, model) => {
  endDemo();
  droid.attach(link, name, model);
  route();
};
bluetooth.onLost = () => { droid.detach(); route(); };
bluetooth.onChange = () => screen?.update?.();

// Screens

const SCREENS = {
  drive: DriveScreen, reactions: ReactionsScreen, modes: ModesScreen, lab: LabScreen, settings: SettingsScreen,
  'modes/route': RouteScreen, 'modes/straight': StraightScreen, 'modes/patrol': PatrolScreen, 'modes/watch': WatchScreen, 'modes/talk': TalkScreen, 'modes/explore': ExploreScreen,
};
const $ = (id) => document.getElementById(id);
const main = $('main'), stop = $('stop'), status = $('status'), back = $('back');
let screen = null, shown = null;

function route() {
  const hash = decodeURIComponent(location.hash.slice(1)) || 'drive';
  const [tab, id] = hash.split('/');
  const make = SCREENS[hash] ?? (tab === 'lab' && id ? (a) => RoutineScreen(a, id) : DriveScreen);
  const offline = !droid.connected && tab !== 'settings';
  const key = offline ? 'connect' : hash;
  if (key !== shown) {
    screen?.leave?.();
    screen = offline ? ConnectScreen(app) : make(app);
    shown = key;
    main.replaceChildren(screen.el);
    main.scrollTop = 0;
    setText($('title'), screen.title);
    document.title = `${screen.title} · Astro Remote`;
  }
  back.hidden = offline || !id;
  back.href = `#${tab}`;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === `#${SCREENS[tab] ? tab : 'drive'}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  refresh();
}

function refresh() {
  document.body.classList.toggle('connected', droid.connected);
  stop.hidden = !droid.connected;
  const { activity, batteryLevel, power } = droid;
  const battery = batteryLevel == null ? '' : ` · about ${Math.round(batteryLevel * 10) * 10}%`;
  setText(status, !droid.connected ? '' : activity ? `${activity.title}: ${activity.status}` : `${droid.name}${battery}${power && power !== 'On battery' ? ` · ${power}` : ''}`);
  status.classList.toggle('warn', /Low|critical/.test(power ?? '') && !activity);
  screen?.update?.();
}

stop.addEventListener('click', () => droid.stop());
window.addEventListener('hashchange', route);

// The droid must not keep driving when nobody is looking at the controls.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    droid.stop();
    droid.tick(seconds());
  } else keepAwake();
});
window.addEventListener('pagehide', () => { droid.stop(); droid.tick(seconds()); });

let lock = null;
async function keepAwake() {
  if (!droid.connected || document.hidden || (lock && !lock.released)) return;
  try { lock = await navigator.wakeLock?.request('screen') ?? null; } catch { /* not allowed, for example on low battery */ }
}

setInterval(() => {
  const now = seconds();
  simulator?.advance(now);
  droid.tick(now);
}, 40);
setInterval(refresh, 100);
setInterval(() => { if (droid.connected) keepAwake(); else if (lock) { lock.release(); lock = null; } }, 5000);

if (new URLSearchParams(location.search).has('demo')) app.startDemo();
route();

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Offline use is unavailable:', e.message));
window.astro = { droid, get simulator() { return simulator; } }; // for tests and tinkering in the console
