// ---------------------------------------------------------------------------
// app.js - dashboard. Plain ES modules, no build step (Tailwind CSS is
// prebuilt into css/app.css - see `npm run build:css`).
// ---------------------------------------------------------------------------

import {
  EFFECTS, api, send, onStatus, toast, latestOnly, refreshIcons, icon, escapeHtml,
  rgbToHex, hexToRgb, sameColor, isFocused, formatTime12, drawStrip,
} from './util.js';
import { initSettings } from './settings.js';

const $ = id => document.getElementById(id);

const state = {
  status: null, // latest /api/status
  config: null, // live settings (presets, effect tuning, ...)
  pageLoadedAt: Date.now(),
};

// DOM handles for per-bar elements, rebuilt whenever the bar count changes.
let bars = []; // [{ fill, picker, lastCss }]
let effectTiles = {}; // name -> { button, canvas }
let presetButtons = [];

// --- Live clock (Eastern Time, same zone the schedule runs on) ---------------

const clockFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
});
const dateFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric',
});
const etPartsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// { day: 0-6, minutes: since midnight } in Eastern Time.
function easternNow() {
  const parts = Object.fromEntries(etPartsFormat.formatToParts(new Date()).map(p => [p.type, p.value]));
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  return { day, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function tickClock() {
  const now = new Date();
  const parts = Object.fromEntries(clockFormat.formatToParts(now).map(p => [p.type, p.value]));
  $('clockHM').textContent = `${parts.hour}:${parts.minute}`;
  $('clockSec').textContent = `:${parts.second}`;
  $('clockAmPm').textContent = parts.dayPeriod;
  $('clockDate').textContent = `${dateFormat.format(now)} · ET`;
  setTimeout(tickClock, 1000 - (Date.now() % 1000) + 5);
}

// --- Status --------------------------------------------------------------------

function applyStatus(status) {
  state.status = status;

  const dot = $('statusDot');
  const ping = $('statusPing');
  if (status.connected) {
    dot.className = 'relative inline-flex size-2.5 rounded-full bg-emerald-400';
    ping.className = 'absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-50';
    $('statusText').textContent = `Live · ${status.port}`;
    $('reconnectBtn').classList.add('hidden');
  } else {
    dot.className = 'relative inline-flex size-2.5 rounded-full bg-rose-500';
    ping.className = 'hidden';
    $('statusText').textContent = 'Not connected';
    $('reconnectBtn').classList.remove('hidden');
  }

  const count = Object.keys(status.fixtures).length;
  if (count !== bars.length) buildBars(count);

  const slider = $('brightnessSlider');
  if (!isFocused(slider)) setBrightnessUi(Math.round(status.brightness * 100));

  $('stopEffectBtn').classList.toggle('hidden', !status.effect);
  updateModeChip();
  updateEffectTiles();
  updatePresetHighlight();
}

async function fetchStatus() {
  try {
    applyStatus(await api('GET', '/api/status'));
  } catch {
    $('statusDot').className = 'relative inline-flex size-2.5 rounded-full bg-rose-500';
    $('statusPing').className = 'hidden';
    $('statusText').textContent = 'Server unreachable';
    $('reconnectBtn').classList.add('hidden');
  }
}

function staticColors() {
  return Object.values(state.status.fixtures);
}

// One color shared by every bar, or null if they differ.
function uniformColor() {
  const colors = staticColors();
  return colors.length && colors.every(c => sameColor(c, colors[0])) ? colors[0] : null;
}

function updateModeChip() {
  const chip = $('modeChip');
  const { effect } = state.status;
  const uniform = uniformColor();

  if (effect) {
    chip.className = 'chip bg-brand-400/15 text-brand-300 ring-1 ring-brand-400/30';
    chip.innerHTML = `<span class="size-1.5 animate-pulse rounded-full bg-brand-400"></span>Effect · ${escapeHtml(EFFECTS[effect]?.label || effect)}`;
  } else if (uniform && uniform.r + uniform.g + uniform.b === 0) {
    chip.className = 'chip bg-white/5 text-slate-400';
    chip.innerHTML = `${icon('moon', 'size-3')} Lights off`;
  } else if (uniform) {
    chip.className = 'chip bg-white/5 text-slate-300';
    chip.innerHTML = `<span class="size-2.5 rounded-full ring-1 ring-white/30" style="background:${rgbToHex(uniform)}"></span>Solid color`;
  } else {
    chip.className = 'chip bg-white/5 text-slate-300';
    chip.innerHTML = `${icon('palette', 'size-3')} Mixed colors`;
  }
  refreshIcons();
}

// --- Light bars ----------------------------------------------------------------

const sendFixture = latestOnly((id, rgb) => send('POST', `/api/color/fixture/${id}`, rgb));

function buildBars(count) {
  const container = $('bars');
  container.style.setProperty('--bar-cols', `repeat(${count}, minmax(0, 1fr))`);
  container.innerHTML = '';
  bars = [];
  for (let id = 1; id <= count; id++) {
    const wrap = document.createElement('div');
    wrap.className = 'group flex h-full min-w-0 flex-col items-center gap-1.5';
    wrap.innerHTML = `
      <div class="relative min-h-20 w-full flex-1 rounded-md ring-1 ring-white/10 transition-shadow duration-150 group-hover:ring-brand-400/60 sm:min-h-36">
        <input type="color" aria-label="Bar ${id} color" class="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
      </div>
      <span class="font-display text-xs font-semibold text-slate-500 group-hover:text-brand-300">${id}</span>`;
    const fill = wrap.firstElementChild;
    const picker = fill.querySelector('input');
    picker.addEventListener('input', () => sendFixture(id, hexToRgb(picker.value)));
    container.appendChild(wrap);
    bars.push({ fill, picker, lastCss: '' });
  }
}

// What each bar is showing right now: the running effect computed locally
// (phase-matched to the server via effectStartedAt) or the static colors.
function currentBarColors() {
  const s = state.status;
  const def = s.effect && EFFECTS[s.effect];
  const opts = s.effect && s.effects && s.effects[s.effect];
  if (def && opts) return def.render((Date.now() - s.effectStartedAt) / 1000, bars.length, opts);
  return s.fixtures;
}

function paintBars() {
  const colors = currentBarColors();
  const k = state.status.brightness;
  bars.forEach((bar, i) => {
    const base = colors[i + 1] || { r: 0, g: 0, b: 0 };
    const out = { r: base.r * k, g: base.g * k, b: base.b * k };
    const rgb = `rgb(${out.r | 0} ${out.g | 0} ${out.b | 0})`;
    const glow = (out.r + out.g + out.b) / 765;
    const css = `${rgb}|${glow.toFixed(2)}`;
    if (css !== bar.lastCss) {
      bar.lastCss = css;
      bar.fill.style.background = `linear-gradient(180deg, rgb(255 255 255 / ${0.25 * glow}), transparent 35%), ${rgb}`;
      bar.fill.style.boxShadow = glow > 0.02 ? `0 0 ${10 + 22 * glow}px -2px ${rgb}` : 'none';
    }
    if (!isFocused(bar.picker)) {
      const hex = rgbToHex(base);
      if (bar.picker.value !== hex) bar.picker.value = hex;
    }
  });
}

// --- Brightness ------------------------------------------------------------------

function setBrightnessUi(pct) {
  const slider = $('brightnessSlider');
  slider.value = pct;
  slider.style.setProperty('--fill', `${pct}%`);
  $('brightnessLabel').textContent = `${pct}%`;
}

const sendBrightness = latestOnly(pct => send('POST', '/api/brightness', { value: pct / 100 }));

function buildBrightness() {
  const slider = $('brightnessSlider');
  slider.addEventListener('input', () => {
    const pct = Number(slider.value);
    setBrightnessUi(pct);
    sendBrightness(pct);
  });
}

// --- Colors (presets + custom) -----------------------------------------------------

const sendAll = latestOnly(rgb => send('POST', '/api/color/all', rgb));

function buildPresets() {
  const container = $('presets');
  container.innerHTML = '';
  presetButtons = state.config.presets.map(p => {
    const btn = document.createElement('button');
    btn.className = 'group flex flex-col gap-1.5 rounded-xl border border-white/5 bg-white/[0.03] p-1.5 text-left transition-all hover:border-white/20 hover:bg-white/[0.06] active:scale-[0.97]';
    const hex = rgbToHex(p);
    btn.innerHTML = `
      <span class="block h-9 w-full rounded-lg ring-1 ring-white/15" style="background:${hex};box-shadow:0 6px 18px -8px ${hex}"></span>
      <span class="truncate px-0.5 text-xs font-medium text-slate-300 group-hover:text-white">${escapeHtml(p.name)}</span>`;
    btn.addEventListener('click', () => send('POST', '/api/color/all', { r: p.r, g: p.g, b: p.b }));
    container.appendChild(btn);
    return { btn, preset: p };
  });
  if (state.status) updatePresetHighlight();
}

function updatePresetHighlight() {
  const uniform = !state.status.effect && uniformColor();
  presetButtons.forEach(({ btn, preset }) => {
    const active = uniform && sameColor(uniform, preset);
    btn.classList.toggle('!border-brand-400', !!active);
    btn.classList.toggle('!bg-brand-400/10', !!active);
  });

  const picker = $('masterPicker');
  if (uniform && !isFocused(picker)) {
    picker.value = rgbToHex(uniform);
    $('masterHexLabel').textContent = picker.value;
  }
}

function buildMasterPicker() {
  const picker = $('masterPicker');
  picker.addEventListener('input', () => {
    $('masterHexLabel').textContent = picker.value;
    sendAll(hexToRgb(picker.value));
  });
}

// --- Effects -----------------------------------------------------------------------

function buildEffectTiles() {
  const container = $('effects');
  container.innerHTML = '';
  effectTiles = {};
  for (const [name, def] of Object.entries(EFFECTS)) {
    const btn = document.createElement('button');
    btn.innerHTML = `
      <canvas class="h-12 w-full"></canvas>
      <span class="mt-3 flex items-center justify-between gap-2">
        <span class="font-display text-lg leading-none font-bold tracking-wide text-white uppercase">${escapeHtml(def.label)}</span>
        <span data-state class="chip shrink-0"></span>
      </span>
      <span class="mt-1.5 block text-xs leading-snug text-slate-400">${escapeHtml(def.description)}</span>`;
    btn.addEventListener('click', () => {
      if (state.status?.effect === name) send('POST', '/api/effect/stop', {});
      else send('POST', '/api/effect/start', { name });
    });
    container.appendChild(btn);
    effectTiles[name] = { btn, canvas: btn.querySelector('canvas'), stateChip: btn.querySelector('[data-state]') };
  }
  updateEffectTiles();
}

function updateEffectTiles() {
  const active = state.status?.effect;
  for (const [name, tile] of Object.entries(effectTiles)) {
    const on = active === name;
    tile.btn.className = `rounded-2xl border p-3 text-left transition-all active:scale-[0.98] ${
      on
        ? 'border-brand-400/70 bg-brand-400/10 shadow-[0_0_40px_-18px_rgb(72_185_255/0.9)]'
        : 'border-white/5 bg-night-950/40 hover:border-brand-400/30 hover:bg-night-950/70'
    }`;
    tile.stateChip.className = `chip shrink-0 ${on ? 'bg-brand-400 text-night-950' : 'bg-white/5 text-slate-400'}`;
    tile.stateChip.innerHTML = on ? `${icon('square', 'size-3 fill-current')} Stop` : `${icon('play', 'size-3 fill-current')} Play`;
  }
  refreshIcons();
}

function paintEffectTiles() {
  const s = state.status;
  const count = bars.length || 20;
  for (const [name, tile] of Object.entries(effectTiles)) {
    const opts = state.config?.effects?.[name];
    if (!opts) continue;
    const startedAt = s?.effect === name ? s.effectStartedAt : state.pageLoadedAt;
    drawStrip(tile.canvas, EFFECTS[name].render((Date.now() - startedAt) / 1000, count, opts), count);
  }
}

// --- Render loop ---------------------------------------------------------------

function frame() {
  if (state.status && bars.length) paintBars();
  paintEffectTiles();
  requestAnimationFrame(frame);
}

// --- Blackout / reconnect / stop -------------------------------------------------

function buildButtons() {
  $('blackoutBtn').addEventListener('click', () => send('POST', '/api/blackout', {}));
  $('stopEffectBtn').addEventListener('click', () => send('POST', '/api/effect/stop', {}));
  $('reconnectBtn').addEventListener('click', async () => {
    const data = await send('POST', '/api/reconnect', {});
    if (data?.ok) toast(`Reconnected on ${data.status.port}`, 'success');
  });
}

// --- Update checker ------------------------------------------------------------

export function applyUpdateStatus(update) {
  if (update.branch && update.localCommit) $('versionText').textContent = `${update.branch} @ ${update.localCommit}`;
  const banner = $('updateBanner');
  if (update.updateAvailable) {
    const commits = update.behind === 1 ? '1 update' : `${update.behind} updates`;
    $('updateBannerText').textContent = `${commits} available for ggLight. After pulling, restart the server (close and re-run start.bat).`;
    banner.classList.replace('hidden', 'flex');
  } else {
    banner.classList.replace('flex', 'hidden');
  }
}

async function fetchUpdateStatus() {
  try {
    applyUpdateStatus(await api('GET', '/api/update/status'));
  } catch {
    // Non-critical background check - stay quiet.
  }
}

export async function pullUpdate(btn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = 'Pulling...';
  try {
    const data = await api('POST', '/api/update/pull');
    toast('Updated! Restart the server (close and re-run start.bat) to load the new version.', 'success');
    applyUpdateStatus(data.status);
  } catch (err) {
    toast(err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = label;
    refreshIcons();
  }
}

function buildUpdateChecker() {
  $('pullUpdateBtn').addEventListener('click', e => pullUpdate(e.currentTarget));
  fetchUpdateStatus();
  setInterval(fetchUpdateStatus, 5 * 60 * 1000); // git state changes rarely
}

// --- Schedule ------------------------------------------------------------------

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const schedule = { saved: null, inputs: {} };

function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

function draftHours() {
  const hours = {};
  for (let d = 0; d < 7; d++) hours[d] = { open: schedule.inputs[d].open.value, close: schedule.inputs[d].close.value };
  return hours;
}

function scheduleDirty() {
  if (!schedule.saved) return false;
  const saved = schedule.saved.hours;
  const draft = draftHours();
  return Object.keys(draft).some(d => !saved[d] || saved[d].open !== draft[d].open || saved[d].close !== draft[d].close);
}

// Plain-language "what happens next", computed from the saved hours.
function nextScheduleText(sched, isOpen) {
  if (!sched.enabled) return 'Schedule is off - lights only change when someone changes them.';
  const { day, minutes } = easternNow();
  const hours = sched.hours;
  const effectLabel = EFFECTS[sched.openEffect || 'blueWave']?.label || 'effect';

  if (isOpen) {
    const today = hours[day];
    const yesterday = hours[(day + 6) % 7];
    const crossesTonight = toMinutes(today.close) <= toMinutes(today.open);
    // Still inside yesterday's late-night session?
    if (toMinutes(yesterday.close) <= toMinutes(yesterday.open) && minutes < toMinutes(yesterday.close)) {
      return `Blackout at ${formatTime12(yesterday.close)} this morning`;
    }
    return `Blackout at ${formatTime12(today.close)}${crossesTonight ? ' (after midnight)' : ' today'}`;
  }
  for (let offset = 0; offset < 7; offset++) {
    const d = (day + offset) % 7;
    const open = toMinutes(hours[d].open);
    if (offset === 0 && open <= minutes) continue;
    const when = offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : DAY_NAMES[d];
    return `${effectLabel} starts ${when} at ${formatTime12(hours[d].open)}`;
  }
  return '—';
}

function buildScheduleDays(hours) {
  const container = $('scheduleDays');
  container.innerHTML = '';
  const today = easternNow().day;
  for (let d = 0; d < 7; d++) {
    const h = hours[d] || { open: '12:00', close: '02:30' };
    const isToday = d === today;
    const card = document.createElement('div');
    card.className = `rounded-xl p-3 ring-1 ${isToday ? 'bg-brand-400/10 ring-brand-400/40' : 'bg-night-950/40 ring-white/5'}`;
    card.innerHTML = `
      <div class="mb-2 flex items-center justify-between">
        <span class="font-display text-base font-bold tracking-wide uppercase ${isToday ? 'text-brand-300' : 'text-slate-200'}">${DAY_NAMES[d]}</span>
        ${isToday ? '<span class="chip bg-brand-400 !px-2 !py-0.5 text-[10px] font-bold text-night-950 uppercase">Today</span>' : ''}
      </div>
      <label class="mb-1.5 flex items-center gap-2 text-xs text-slate-400">
        <span class="w-11 shrink-0">Opens</span><input type="time" data-kind="open" class="input !px-2 !py-1.5" value="${h.open}" />
      </label>
      <label class="flex items-center gap-2 text-xs text-slate-400">
        <span class="w-11 shrink-0">Closes</span><input type="time" data-kind="close" class="input !px-2 !py-1.5" value="${h.close}" />
      </label>`;
    const open = card.querySelector('[data-kind="open"]');
    const close = card.querySelector('[data-kind="close"]');
    [open, close].forEach(input => input.addEventListener('input', updateScheduleDirty));
    schedule.inputs[d] = { open, close };
    container.appendChild(card);
  }
}

function updateScheduleDirty() {
  const dirty = scheduleDirty();
  $('scheduleSaveBtn').disabled = !dirty;
  $('scheduleRevertBtn').classList.toggle('hidden', !dirty);
  $('scheduleDirty').classList.toggle('hidden', !dirty);
}

function applySchedule(data) {
  const { schedule: sched, isOpen } = data;
  const firstLoad = !schedule.saved;
  const hadEdits = !firstLoad && scheduleDirty();
  schedule.saved = sched;
  schedule.isOpen = isOpen;

  // Never overwrite hours someone is in the middle of editing.
  if (firstLoad || !hadEdits) buildScheduleDays(sched.hours);
  updateScheduleDirty();

  $('scheduleEnabled').checked = sched.enabled;
  const select = $('scheduleEffect');
  if (!isFocused(select)) select.value = sched.openEffect || 'blueWave';

  const badge = $('scheduleBadge');
  if (!sched.enabled) {
    badge.className = 'chip bg-white/5 text-slate-400';
    badge.textContent = 'Off';
  } else if (isOpen) {
    badge.className = 'chip bg-emerald-400/15 text-emerald-300 ring-1 ring-emerald-400/30';
    badge.textContent = 'Open now';
  } else {
    badge.className = 'chip bg-white/5 text-slate-300 ring-1 ring-white/10';
    badge.textContent = 'Closed now';
  }
  $('scheduleNext').textContent = nextScheduleText(sched, isOpen);
}

async function fetchSchedule() {
  try {
    applySchedule(await api('GET', '/api/schedule'));
  } catch {
    // Non-critical; the rest of the dashboard keeps working.
  }
}

function buildSchedule() {
  $('scheduleEffect').innerHTML = Object.entries(EFFECTS)
    .map(([name, def]) => `<option value="${name}" class="bg-night-800">${escapeHtml(def.label)}</option>`)
    .join('');

  $('scheduleEnabled').addEventListener('change', async e => {
    const result = await send('POST', '/api/schedule', { enabled: e.target.checked });
    if (result) {
      applySchedule(result);
      toast(e.target.checked ? 'Auto schedule turned on' : 'Auto schedule turned off', 'success');
    } else {
      e.target.checked = !e.target.checked;
    }
  });

  $('scheduleEffect').addEventListener('change', async e => {
    const result = await send('POST', '/api/schedule', { openEffect: e.target.value });
    if (result) {
      applySchedule(result);
      toast(`${EFFECTS[e.target.value].label} will play at opening`, 'success');
    }
  });

  $('scheduleSaveBtn').addEventListener('click', async () => {
    const result = await send('POST', '/api/schedule', { hours: draftHours() });
    if (result) {
      schedule.saved = result.schedule;
      applySchedule(result);
      toast('Opening hours saved', 'success');
    }
  });

  $('scheduleRevertBtn').addEventListener('click', () => {
    buildScheduleDays(schedule.saved.hours);
    updateScheduleDirty();
  });

  fetchSchedule();
  setInterval(fetchSchedule, 30 * 1000);
}

// --- Settings hand-off -----------------------------------------------------------

async function fetchConfig() {
  const data = await api('GET', '/api/config');
  state.config = data.config;
  return data;
}

function onConfigSaved(config) {
  state.config = config;
  buildPresets();
  fetchStatus();
  fetchSchedule();
}

// --- Init ------------------------------------------------------------------------

async function init() {
  onStatus(applyStatus);
  tickClock();
  buildBrightness();
  buildMasterPicker();
  buildButtons();
  buildEffectTiles();
  buildUpdateChecker();
  buildSchedule();
  refreshIcons();

  try {
    await fetchConfig();
    buildPresets();
  } catch (err) {
    toast(`Could not load settings: ${err.message}`);
  }
  await fetchStatus();

  initSettings({
    getConfig: () => state.config,
    getStatus: () => state.status,
    onSaved: onConfigSaved,
    applyUpdateStatus,
    pullUpdate,
  });

  setInterval(fetchStatus, 3000);
  requestAnimationFrame(frame);
}

init();
