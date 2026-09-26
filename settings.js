// ---------------------------------------------------------------------------
// settings.js
//
// Live, app-editable configuration. Starts from the factory defaults in
// config.js and layers whatever staff saved from the dashboard's Settings
// menu (persisted to settings.json, gitignored) on top.
//
// `config` is a single object that is mutated IN PLACE on save/reset, so
// every module holding a reference to it (dmxController, server routes) sees
// new values on its next read without having to re-require anything.
// ---------------------------------------------------------------------------

const fs = require('fs');
const path = require('path');
const defaults = require('./config');
const { CATALOG } = require('./effects');

const SETTINGS_FILE = path.join(__dirname, 'settings.json');

const ROLE_LABELS = {
  dimmer: 'Master dimmer',
  strobe: 'Strobe',
  r: 'Red',
  g: 'Green',
  b: 'Blue',
  mode: 'Mode / program',
  speed: 'Program speed',
  background: 'Background color',
};
const ROLE_KEYS = Object.keys(ROLE_LABELS);
const STATIC_KEYS = ['dimmer', 'strobe', 'mode', 'speed', 'background'];
const MAX_PRESETS = 30;

const config = {};

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Objects merge recursively; arrays and primitives in `over` replace `base`.
function deepMerge(base, over) {
  if (!isPlainObject(base) || !isPlainObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [key, value] of Object.entries(over)) {
    out[key] = key in base ? deepMerge(base[key], value) : value;
  }
  return out;
}

// Validate + normalize a full config object. Returns a clean copy containing
// only known keys, or throws an Error whose message lists every problem in
// plain language (shown to staff as-is in the Settings menu).
function normalize(input) {
  const errors = [];

  function number(value, label, { min, max, integer = false }) {
    const n = Number(value);
    if (value === null || value === '' || !Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || n > max) {
      errors.push(`${label} must be ${integer ? 'a whole number' : 'a number'} from ${min} to ${max}.`);
      return min;
    }
    return n;
  }

  function rgb(value, label) {
    const ok = isPlainObject(value) && ['r', 'g', 'b'].every(k => Number.isInteger(value[k]) && value[k] >= 0 && value[k] <= 255);
    if (!ok) {
      errors.push(`${label} is not a valid color.`);
      return { r: 0, g: 0, b: 0 };
    }
    return { r: value.r, g: value.g, b: value.b };
  }

  const inDmx = isPlainObject(input.dmx) ? input.dmx : {};
  const vendor = String(inDmx.ftdiVendorId || '').trim();
  if (!/^[0-9a-f]{4}$/i.test(vendor)) errors.push('USB vendor ID must be 4 hex characters (normally 0403).');
  const manualPort = typeof inDmx.manualPort === 'string' ? inDmx.manualPort.trim() : '';
  if (manualPort.length > 64) errors.push('COM port name is too long.');

  const dmx = {
    ftdiVendorId: vendor.toLowerCase(),
    manualPort: manualPort || null,
    universeName: typeof inDmx.universeName === 'string' && inDmx.universeName ? inDmx.universeName : defaults.dmx.universeName,
    refreshRateHz: number(inDmx.refreshRateHz, 'DMX refresh rate', { min: 10, max: 44, integer: true }),
  };

  const layoutErrors = errors.length;
  const fixtureCount = number(input.fixtureCount, 'Number of bars', { min: 1, max: 170, integer: true });
  const channelsPerFixture = number(input.channelsPerFixture, 'Channels per bar', { min: 1, max: 32, integer: true });
  const layoutOk = errors.length === layoutErrors;
  if (layoutOk && fixtureCount * channelsPerFixture > 512) {
    errors.push(`${fixtureCount} bars x ${channelsPerFixture} channels = ${fixtureCount * channelsPerFixture}, which is over the 512-channel DMX limit.`);
  }

  const inRoles = isPlainObject(input.channelRoles) ? input.channelRoles : {};
  const channelRoles = {};
  // If channels-per-bar itself is invalid, don't pile a misleading
  // "must be from 0 to 0" error onto every role as well.
  const maxChannel = layoutOk ? channelsPerFixture - 1 : 31;
  for (const role of ROLE_KEYS) {
    const channel = number(inRoles[role], `Channel for ${ROLE_LABELS[role]}`, { min: 0, max: 31, integer: true });
    if (channel > maxChannel) errors.push(`${ROLE_LABELS[role]} is set to CH${channel + 1}, but each bar only has ${channelsPerFixture} channels.`);
    channelRoles[role] = channel;
  }
  const used = Object.values(channelRoles);
  if (new Set(used).size !== used.length) errors.push('Two functions are mapped to the same channel - each channel can only do one job.');

  const inStatic = isPlainObject(input.staticChannelValues) ? input.staticChannelValues : {};
  const staticChannelValues = {};
  for (const role of STATIC_KEYS) {
    staticChannelValues[role] = number(inStatic[role], `Fixed value for ${ROLE_LABELS[role]}`, { min: 0, max: 255, integer: true });
  }

  const presets = [];
  if (!Array.isArray(input.presets)) {
    errors.push('Presets must be a list.');
  } else {
    if (input.presets.length > MAX_PRESETS) errors.push(`You can have at most ${MAX_PRESETS} presets.`);
    input.presets.slice(0, MAX_PRESETS).forEach((p, i) => {
      const name = isPlainObject(p) && typeof p.name === 'string' ? p.name.trim() : '';
      if (!name || name.length > 24) errors.push(`Preset #${i + 1} needs a name (up to 24 characters).`);
      presets.push({ name, ...rgb(p, `Preset "${name || i + 1}"`) });
    });
  }

  const inEffects = isPlainObject(input.effects) ? input.effects : {};
  const effects = {};
  for (const [name, def] of Object.entries(CATALOG)) {
    const inOpts = isPlainObject(inEffects[name]) ? inEffects[name] : {};
    const opts = {};
    for (const param of def.params) {
      const label = `${def.label} - ${param.label}`;
      opts[param.key] = param.type === 'color'
        ? rgb(inOpts[param.key], label)
        : number(inOpts[param.key], label, param);
    }
    effects[name] = opts;
  }

  if (errors.length) {
    const err = new Error(errors.join('\n'));
    err.errors = errors;
    throw err;
  }

  return { dmx, fixtureCount, channelsPerFixture, channelRoles, staticChannelValues, presets, effects };
}

// Swap the contents of the shared `config` object for `next`, and report
// which areas changed so callers know whether to reconnect / re-layout.
function apply(next) {
  const prev = clone(config);
  for (const key of Object.keys(config)) delete config[key];
  Object.assign(config, next);

  const changed = key => JSON.stringify(prev[key]) !== JSON.stringify(next[key]);
  return {
    dmx: changed('dmx'),
    layout: ['fixtureCount', 'channelsPerFixture', 'channelRoles', 'staticChannelValues'].some(changed),
  };
}

function load() {
  let saved = {};
  try {
    if (fs.existsSync(SETTINGS_FILE)) saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch (err) {
    console.error('[settings] could not read settings.json, using defaults:', err.message);
  }
  try {
    apply(normalize(deepMerge(clone(defaults), saved)));
  } catch (err) {
    console.error('[settings] saved settings are invalid, using defaults:\n' + err.message);
    apply(normalize(clone(defaults)));
  }
}

// Validate, persist and apply a full config coming from the Settings menu.
// Missing keys fall back to defaults. Throws (without changing anything) if
// validation fails.
function save(input) {
  const next = normalize(deepMerge(clone(defaults), isPlainObject(input) ? input : {}));
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(next, null, 2), 'utf8');
  return apply(next);
}

function reset() {
  if (fs.existsSync(SETTINGS_FILE)) fs.unlinkSync(SETTINGS_FILE);
  return apply(normalize(clone(defaults)));
}

function getDefaults() {
  return normalize(clone(defaults));
}

load();

module.exports = { config, save, reset, getDefaults };
