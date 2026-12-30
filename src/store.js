/** Everything the user made or chose, kept in this browser. */
const PREFIX = 'astro-remote:';

function read(key, fallback) {
  try {
    const text = localStorage.getItem(PREFIX + key);
    return text == null ? fallback : JSON.parse(text);
  } catch { return fallback; }
}

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export class Store {
  /** Set when the browser refuses to save, for example in private browsing. */
  problem = null;

  constructor(defaults) {
    this.data = Object.fromEntries(Object.entries(defaults).map(([key, value]) => {
      const saved = read(key, null);
      if (saved == null || Array.isArray(saved) !== Array.isArray(value)) return [key, structuredClone(value)];
      return [key, Array.isArray(value) ? saved : { ...value, ...saved }];
    }));
  }

  save(key) {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(this.data[key]));
      this.problem = null;
    } catch (error) { this.problem = error.message; }
  }

  /** Adds an item to a list, or replaces the one with the same id. */
  put(key, item) {
    const list = this.data[key], index = list.findIndex((i) => i.id === item.id);
    if (index < 0) list.push(item);
    else list[index] = item;
    this.save(key);
  }

  remove(key, id) {
    this.data[key] = this.data[key].filter((i) => i.id !== id);
    this.save(key);
  }
}

const isNumber = Number.isFinite;
const isList = (list, check) => Array.isArray(list) && list.every(check);
const isNamed = (item) => typeof item?.id === 'string' && typeof item.name === 'string';

/** Checks a backup file made by this app. Throws if it is anything else. */
export function readBackup(text, stepTypes) {
  const backup = JSON.parse(text);
  const { routes = [], routines = [], films = [] } = backup ?? {};
  const good = backup?.app === 'astro-remote'
    && isList(routes, (r) => isNamed(r) && isList(r.points, (p) => isNumber(p?.x) && isNumber(p?.y)))
    && isList(routines, (r) => isNamed(r) && isList(r.steps, (s) => {
      const type = Object.hasOwn(stepTypes, s?.type) && stepTypes[s.type];
      // Every value a step needs must be there and be of the right kind.
      return type && Object.entries(type.start).every(([k, v]) => (Array.isArray(v) ? isList(s[k] ?? v, isNumber) : typeof (s[k] ?? v) === typeof v))
        && (type.fields ?? []).every(([k, , , low, high]) => s[k] >= low && s[k] <= high);
    }))
    && isList(films, (f) => isNamed(f) && isList(f.cues, (c) => isNumber(c?.time) && isNumber(c?.emote)));
  if (!good) throw new Error('It is not an Astro Remote backup.');
  return { routes, routines, films };
}
