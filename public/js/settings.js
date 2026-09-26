// ---------------------------------------------------------------------------
// settings.js - the Settings drawer. Edits a draft copy of the live config
// (GET /api/config) and saves it all at once with PUT /api/config. The server
// validates everything and replies with plain-language errors, which are
// shown at the top of the drawer.
// ---------------------------------------------------------------------------

import {
  EFFECTS, api, toast, refreshIcons, icon, escapeHtml, clone, rgbToHex, hexToRgb, drawStrip,
} from './util.js';

const $ = id => document.getElementById(id);

const TABS = [
  { id: 'presets', label: 'Colors', icon: 'palette' },
  { id: 'effects', label: 'Effects', icon: 'sparkles' },
  { id: 'hardware', label: 'Hardware', icon: 'cable' },
  { id: 'system', label: 'System', icon: 'info' },
];

const ROLES = [
  { key: 'dimmer', label: 'Master dimmer', hint: 'Keep at 255 - brightness is handled by the app.' },
  { key: 'strobe', label: 'Strobe', hint: '0 = no strobe.' },
  { key: 'r', label: 'Red', live: true },
  { key: 'g', label: 'Green', live: true },
  { key: 'b', label: 'Blue', live: true },
  { key: 'mode', label: 'Mode / program', hint: 'Must stay 0-2 (static color), or the bars run their own built-in shows.' },
  { key: 'speed', label: 'Program speed', hint: 'Unused while mode is static.' },
  { key: 'background', label: 'Background color', hint: 'Unused while mode is static.' },
];

const HARDWARE_KEYS = ['dmx', 'fixtureCount', 'channelsPerFixture', 'channelRoles', 'staticChannelValues'];

let ctx = null; // callbacks from app.js
const S = {
  open: false,
  tab: 'presets',
  saved: null,
  draft: null,
  defaults: null,
  errors: [],
  ports: null,
  update: null,
  saving: false,
};

// --- Draft helpers ---------------------------------------------------------------

function isDirty() {
  return !!S.draft && JSON.stringify(S.draft) !== JSON.stringify(S.saved);
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
}

function setPath(obj, path, value) {
  const keys = path.split('.');
  const last = keys.pop();
  const parent = keys.reduce((o, k) => o[k], obj);
  parent[last] = value;
}

function readInput(el) {
  switch (el.dataset.type) {
    case 'number': return el.value === '' ? '' : Number(el.value);
    case 'color': return { ...getPath(S.draft, el.dataset.path), ...hexToRgb(el.value) };
    case 'port': return el.value || null;
    default: return el.value;
  }
}

// Effect options can be half-typed (empty / out of range) while editing;
// only preview them once they're something the renderer can use.
function usableOptions(def, opts) {
  return opts && def.params.every(p => p.type === 'color'
    || (typeof opts[p.key] === 'number' && opts[p.key] >= p.min && opts[p.key] <= p.max));
}

function barCount() {
  const n = S.draft?.fixtureCount;
  return Number.isInteger(n) && n > 0 && n <= 170 ? n : 20;
}

// --- Open / close --------------------------------------------------------------

async function openDrawer(tab) {
  try {
    const data = await api('GET', '/api/config');
    S.saved = clone(data.config);
    S.draft = clone(data.config);
    S.defaults = data.defaults;
  } catch (err) {
    toast(`Could not load settings: ${err.message}`);
    return;
  }
  S.errors = [];
  if (tab) S.tab = tab;
  S.open = true;
  $('settings').classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  render();
  requestAnimationFrame(previewLoop);
}

function closeDrawer() {
  if (isDirty() && !confirm('You have unsaved settings. Close and throw them away?')) return;
  S.open = false;
  $('settings').classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
}

// --- Rendering -------------------------------------------------------------------

function render() {
  $('settingsTabs').innerHTML = TABS.map(t => `
    <button class="tab" role="tab" data-tab="${t.id}" aria-selected="${t.id === S.tab}">
      ${icon(t.icon, 'size-4')}<span class="hidden xs:inline">${t.label}</span>
    </button>`).join('');

  const errors = S.errors.length ? `
    <div class="mb-5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-4 text-sm text-rose-200">
      <div class="mb-2 flex items-center gap-2 font-semibold">${icon('circle-alert', 'size-4')} Couldn't save - please fix:</div>
      <ul class="list-disc space-y-1 pl-5 text-rose-200/90">${S.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
    </div>` : '';

  const body = { presets: renderPresets, effects: renderEffects, hardware: renderHardware, system: renderSystem }[S.tab]();
  $('settingsBody').innerHTML = errors + body;
  refreshIcons();
  updateFooter();

  if (S.tab === 'system' && !S.update) loadUpdateStatus();
}

function updateFooter() {
  const dirty = isDirty();
  $('settingsSave').disabled = !dirty || S.saving;
  $('settingsDiscard').disabled = !dirty || S.saving;
  $('settingsDirty').innerHTML = dirty
    ? `<span class="size-2 rounded-full bg-amber-400"></span><span class="text-amber-300">Unsaved changes</span>`
    : `${icon('check', 'size-3.5')} All changes saved`;
  refreshIcons();
}

function sectionHeader(title, hint, resetKey) {
  return `
    <div class="mb-3 flex items-start justify-between gap-3">
      <div>
        <h3 class="font-display text-lg font-bold tracking-wide text-white uppercase">${title}</h3>
        ${hint ? `<p class="mt-0.5 text-xs text-slate-400">${hint}</p>` : ''}
      </div>
      ${resetKey ? `<button class="btn btn-ghost shrink-0 !px-2.5 !py-1.5 text-xs" data-action="reset-section" data-section="${resetKey}">${icon('rotate-ccw', 'size-3.5')} Defaults</button>` : ''}
    </div>`;
}

function field(label, control, hint = '') {
  return `
    <label class="block">
      <span class="mb-1.5 block text-sm font-medium text-slate-200">${label}</span>
      ${control}
      ${hint ? `<span class="mt-1 block text-xs text-slate-500">${hint}</span>` : ''}
    </label>`;
}

// Colors tab --------------------------------------------------------------------

function renderPresets() {
  const rows = S.draft.presets.map((p, i) => `
    <div class="flex items-center gap-2 rounded-xl bg-night-950/40 p-2 ring-1 ring-white/5">
      <input type="color" class="swatch-input h-10 w-12 shrink-0 rounded-lg" value="${rgbToHex(p)}" data-path="presets.${i}" data-type="color" aria-label="Color" />
      <input type="text" class="input" maxlength="24" placeholder="Name" value="${escapeHtml(p.name)}" data-path="presets.${i}.name" aria-label="Name" />
      <div class="flex shrink-0">
        <button class="btn !p-2 text-slate-400 hover:text-white" data-action="move-preset" data-index="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up">${icon('chevron-up')}</button>
        <button class="btn !p-2 text-slate-400 hover:text-white" data-action="move-preset" data-index="${i}" data-dir="1" ${i === S.draft.presets.length - 1 ? 'disabled' : ''} aria-label="Move down">${icon('chevron-down')}</button>
        <button class="btn !p-2 text-slate-400 hover:text-rose-300" data-action="remove-preset" data-index="${i}" aria-label="Delete">${icon('trash-2')}</button>
      </div>
    </div>`).join('');

  return `
    ${sectionHeader('Quick colors', 'The color buttons on the dashboard. Tap a swatch to change it.', 'presets')}
    <div class="space-y-2">${rows || '<p class="py-6 text-center text-sm text-slate-500">No colors yet.</p>'}</div>
    <button class="btn btn-ghost mt-3 w-full border-dashed" data-action="add-preset" ${S.draft.presets.length >= 30 ? 'disabled' : ''}>
      ${icon('plus')} Add color
    </button>`;
}

// Effects tab -------------------------------------------------------------------

function paramControl(name, p) {
  const path = `effects.${name}.${p.key}`;
  const value = S.draft.effects[name][p.key];
  if (p.type === 'color') {
    return `
      <label class="flex items-center gap-3 rounded-lg bg-night-950/40 p-2 ring-1 ring-white/5">
        <input type="color" class="swatch-input h-9 w-11 shrink-0 rounded-md" value="${rgbToHex(value)}" data-path="${path}" data-type="color" />
        <span class="text-sm text-slate-200">${p.label}</span>
      </label>`;
  }
  return `
    <div class="sm:col-span-2">
      <div class="mb-1.5 flex items-baseline justify-between gap-2">
        <span class="text-sm font-medium text-slate-200">${p.label}${p.hint ? ` <span class="text-xs font-normal text-slate-500">· ${p.hint}</span>` : ''}</span>
      </div>
      <div class="flex items-center gap-3">
        <input type="range" class="range" min="${p.min}" max="${p.max}" step="${p.step}" value="${value}" data-path="${path}" data-type="number" style="--fill:${((value - p.min) / (p.max - p.min)) * 100}%" />
        <div class="flex w-28 shrink-0 items-center gap-1.5">
          <input type="number" class="input !px-2 !py-1.5 text-right" min="${p.min}" max="${p.max}" step="${p.step}" value="${value}" data-path="${path}" data-type="number" />
          <span class="w-8 text-xs text-slate-500">${p.unit || ''}</span>
        </div>
      </div>
    </div>`;
}

function renderEffects() {
  const cards = Object.entries(EFFECTS).map(([name, def]) => `
    <details class="group rounded-xl bg-night-950/40 ring-1 ring-white/5 open:ring-brand-400/30">
      <summary class="flex cursor-pointer list-none items-center gap-3 p-3 [&::-webkit-details-marker]:hidden">
        <canvas data-preview="${name}" class="h-9 w-24 shrink-0 sm:w-32"></canvas>
        <span class="min-w-0 flex-1">
          <span class="block font-display text-base leading-tight font-bold tracking-wide text-white uppercase">${escapeHtml(def.label)}</span>
          <span class="block truncate text-xs text-slate-400">${escapeHtml(def.description)}</span>
        </span>
        ${icon('chevron-down', 'size-4 shrink-0 text-slate-400 transition-transform group-open:rotate-180')}
      </summary>
      <div class="border-t border-white/5 p-4">
        <div class="grid gap-4 sm:grid-cols-2">${def.params.map(p => paramControl(name, p)).join('')}</div>
        <div class="mt-4 flex justify-end">
          <button class="btn btn-ghost !px-2.5 !py-1.5 text-xs" data-action="reset-effect" data-name="${name}">${icon('rotate-ccw', 'size-3.5')} Reset this effect</button>
        </div>
      </div>
    </details>`).join('');

  return `
    ${sectionHeader('Effect tuning', 'Change speed, size and colors. The previews update as you go; press Save to send it to the lights. A running effect updates instantly.', 'effects')}
    <div class="space-y-2.5">${cards}</div>`;
}

// Hardware tab ------------------------------------------------------------------

function portOptions() {
  const current = S.draft.dmx.manualPort;
  const opts = [`<option value="" class="bg-night-800">Auto-detect (recommended)</option>`];
  const seen = new Set();
  (S.ports || []).forEach(p => {
    seen.add(p.path);
    const desc = [p.manufacturer, p.isDmx ? 'DMX cable' : null].filter(Boolean).join(' · ');
    opts.push(`<option value="${escapeHtml(p.path)}" class="bg-night-800" ${p.path === current ? 'selected' : ''}>${escapeHtml(p.path)}${desc ? ` - ${escapeHtml(desc)}` : ''}</option>`);
  });
  if (current && !seen.has(current)) {
    opts.push(`<option value="${escapeHtml(current)}" class="bg-night-800" selected>${escapeHtml(current)}</option>`);
  }
  return opts.join('');
}

function renderHardware() {
  const d = S.draft;
  const status = ctx.getStatus();
  const cpf = Number.isInteger(d.channelsPerFixture) && d.channelsPerFixture > 0 ? d.channelsPerFixture : 8;
  const channelOptions = selected => Array.from({ length: cpf }, (_, i) =>
    `<option value="${i}" class="bg-night-800" ${i === selected ? 'selected' : ''}>CH${i + 1}</option>`).join('');

  const addresses = Array.from({ length: barCount() }, (_, i) => `
    <div class="rounded-md bg-night-950/50 px-2 py-1.5 text-center ring-1 ring-white/5">
      <div class="text-[10px] text-slate-500 uppercase">Bar ${i + 1}</div>
      <div class="font-mono text-sm font-semibold text-brand-300">${String(1 + i * cpf).padStart(3, '0')}</div>
    </div>`).join('');

  const roleRows = ROLES.map(r => `
    <tr class="border-t border-white/5">
      <td class="py-2.5 pr-3">
        <div class="text-sm font-medium text-slate-200">${r.label}</div>
        ${r.hint ? `<div class="text-xs text-slate-500">${r.hint}</div>` : ''}
      </td>
      <td class="w-24 py-2.5 pr-3">
        <select class="input !px-2 !py-1.5" data-path="channelRoles.${r.key}" data-type="number">${channelOptions(d.channelRoles[r.key])}</select>
      </td>
      <td class="w-24 py-2.5">
        ${r.live
          ? '<span class="chip bg-brand-400/10 text-brand-300">Live color</span>'
          : `<input type="number" class="input !px-2 !py-1.5" min="0" max="255" step="1" value="${d.staticChannelValues[r.key]}" data-path="staticChannelValues.${r.key}" data-type="number" />`}
      </td>
    </tr>`).join('');

  return `
    <div class="mb-6 flex gap-3 rounded-xl border border-amber-400/25 bg-amber-400/10 p-4 text-sm text-amber-100">
      ${icon('triangle-alert', 'size-5 shrink-0 text-amber-300')}
      <div>
        <div class="font-semibold">For setup and troubleshooting only</div>
        <div class="mt-0.5 text-amber-100/80">These must match how the bars are physically set up. Wrong values = wrong colors or dark bars. Saving a new COM port or refresh rate reconnects the lights (a quick flicker).</div>
      </div>
    </div>

    ${sectionHeader('DMX connection', `Currently: ${status?.connected ? `connected on <span class="font-semibold text-emerald-300">${escapeHtml(status.port)}</span>` : '<span class="font-semibold text-rose-300">not connected</span>'}`, 'hardware')}
    <div class="space-y-4">
      ${field('COM port', `
        <div class="flex gap-2">
          <select class="input" data-path="dmx.manualPort" data-type="port">${portOptions()}</select>
          <button class="btn btn-ghost shrink-0 !py-2" data-action="scan-ports">${icon('search', 'size-4')} Scan</button>
        </div>`, S.ports ? `${S.ports.length} port(s) found.` : 'Leave on Auto-detect unless the app picks the wrong device. Press Scan to list ports.')}
      <div class="grid gap-4 sm:grid-cols-2">
        ${field('Refresh rate (fps)', `<input type="number" class="input" min="10" max="44" step="1" value="${d.dmx.refreshRateHz}" data-path="dmx.refreshRateHz" data-type="number" />`, 'Normal range 21-44. This cable is happiest at 21.')}
        ${field('USB vendor ID', `<input type="text" class="input font-mono" maxlength="4" value="${escapeHtml(d.dmx.ftdiVendorId)}" data-path="dmx.ftdiVendorId" />`, 'Used by auto-detect. FTDI cables are 0403.')}
      </div>
    </div>

    <div class="my-6 border-t border-white/5"></div>

    ${sectionHeader('Bars', 'How many bars are chained, and how many DMX channels each one uses (its menu mode).')}
    <div class="grid gap-4 sm:grid-cols-2">
      ${field('Number of bars', `<input type="number" class="input" min="1" max="170" step="1" value="${d.fixtureCount}" data-path="fixtureCount" data-type="number" data-rerender />`)}
      ${field('Channels per bar', `<input type="number" class="input" min="1" max="32" step="1" value="${d.channelsPerFixture}" data-path="channelsPerFixture" data-type="number" data-rerender />`)}
    </div>
    <div class="mt-4">
      <div class="label mb-2">Set each bar's DMX address (on the bar's own menu) to:</div>
      <div class="grid grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-8">${addresses}</div>
      <p class="mt-2 text-xs text-slate-500">Bar 1 is the one closest to the USB-DMX cable.</p>
    </div>

    <div class="my-6 border-t border-white/5"></div>

    ${sectionHeader('Channel map', 'Which channel of each bar does what, and the fixed value sent to the non-color channels. Check against the bar\'s manual.')}
    <div class="overflow-x-auto">
      <table class="w-full text-left">
        <thead><tr class="label"><th class="pb-2 font-semibold">Function</th><th class="pb-2 font-semibold">Channel</th><th class="pb-2 font-semibold">Value</th></tr></thead>
        <tbody>${roleRows}</tbody>
      </table>
    </div>`;
}

// System tab --------------------------------------------------------------------

function renderSystem() {
  const status = ctx.getStatus();
  const u = S.update;
  const updateLine = !u
    ? 'Checking...'
    : u.error
      ? `<span class="text-rose-300">${escapeHtml(u.error)}</span>`
      : u.updateAvailable
        ? `<span class="font-semibold text-amber-300">${u.behind} update(s) available</span>`
        : '<span class="text-emerald-300">Up to date</span>';

  return `
    <div class="grid gap-3 sm:grid-cols-2">
      <div class="rounded-xl bg-night-950/40 p-4 ring-1 ring-white/5">
        <div class="label mb-2">Lights connection</div>
        <div class="flex items-center gap-2 text-sm font-semibold ${status?.connected ? 'text-emerald-300' : 'text-rose-300'}">
          ${icon(status?.connected ? 'plug-zap' : 'unplug', 'size-4')}
          ${status?.connected ? `Connected on ${escapeHtml(status.port)}` : 'Not connected'}
        </div>
        <button class="btn btn-ghost mt-3 w-full" data-action="reconnect">${icon('refresh-cw')} Reconnect</button>
      </div>
      <div class="rounded-xl bg-night-950/40 p-4 ring-1 ring-white/5">
        <div class="label mb-2">Software</div>
        <div class="font-mono text-sm text-slate-200">${u?.branch ? `${escapeHtml(u.branch)} @ ${escapeHtml(u.localCommit)}` : '—'}</div>
        <div class="mt-0.5 text-xs">${updateLine}</div>
        ${u?.updateAvailable
          ? `<button class="btn mt-3 w-full bg-amber-400 text-night-950 hover:bg-amber-300" data-action="pull-update">${icon('download')} Pull update</button>`
          : `<button class="btn btn-ghost mt-3 w-full" data-action="check-updates">${icon('refresh-ccw')} Check for updates</button>`}
      </div>
    </div>

    <div class="mt-6">
      ${sectionHeader('Quick guide for staff')}
      <ul class="space-y-2.5 text-sm text-slate-300">
        ${[
          ['power', '<b>Blackout</b> turns every light off instantly.'],
          ['palette', '<b>Colors</b> set all bars to one color. <b>Tap a single bar</b> to color just that one.'],
          ['sparkles', '<b>Effects</b> animate the bars. Picking any color stops the effect.'],
          ['sun-dim', '<b>Brightness</b> dims whatever is showing - it doesn\'t stop effects.'],
          ['calendar-clock', '<b>Auto Schedule</b> starts the chosen effect at opening and blacks out at closing.'],
          ['unplug', 'Status says <b>not connected</b>? Check the USB cable, then press <b>Reconnect</b>.'],
        ].map(([ic, text]) => `<li class="flex gap-3">${icon(ic, 'size-4 mt-0.5 shrink-0 text-brand-400')}<span>${text}</span></li>`).join('')}
      </ul>
    </div>

    <div class="mt-8 rounded-xl border border-rose-400/20 p-4">
      <div class="text-sm font-semibold text-rose-200">Factory reset</div>
      <p class="mt-1 text-xs text-slate-400">Put every setting in this menu (colors, effects, hardware) back to the original defaults. Opening hours are not affected.</p>
      <button class="btn btn-danger mt-3" data-action="factory-reset">${icon('rotate-ccw')} Reset all settings</button>
    </div>`;
}

// --- Live effect previews --------------------------------------------------------

const previewStartedAt = Date.now();

function previewLoop() {
  if (!S.open) return;
  if (S.tab === 'effects') {
    const count = barCount();
    document.querySelectorAll('#settingsBody canvas[data-preview]').forEach(canvas => {
      const name = canvas.dataset.preview;
      const def = EFFECTS[name];
      const opts = S.draft.effects[name];
      if (usableOptions(def, opts)) drawStrip(canvas, def.render((Date.now() - previewStartedAt) / 1000, count, opts), count);
    });
  }
  requestAnimationFrame(previewLoop);
}

// --- Actions -----------------------------------------------------------------------

async function save() {
  S.saving = true;
  updateFooter();
  try {
    const data = await api('PUT', '/api/config', { config: S.draft });
    S.saved = clone(data.config);
    S.draft = clone(data.config);
    S.errors = [];
    ctx.onSaved(data.config);
    toast('Settings saved', 'success');
    if (data.warning) toast(data.warning);
  } catch (err) {
    S.errors = err.data?.errors || [err.message];
    toast('Some settings need fixing before they can be saved.');
  } finally {
    S.saving = false;
    render();
    $('settingsBody').scrollTop = 0;
  }
}

async function loadUpdateStatus(force = false) {
  try {
    S.update = await api(force ? 'POST' : 'GET', force ? '/api/update/check' : '/api/update/status');
    ctx.applyUpdateStatus(S.update);
  } catch (err) {
    S.update = { error: err.message };
  }
  if (S.open && S.tab === 'system') render();
}

const actions = {
  'add-preset'() {
    S.draft.presets.push({ name: 'New color', r: 72, g: 185, b: 255 });
    render();
    const inputs = document.querySelectorAll('#settingsBody input[type="text"]');
    inputs[inputs.length - 1]?.select();
  },
  'remove-preset'(el) {
    S.draft.presets.splice(Number(el.dataset.index), 1);
    render();
  },
  'move-preset'(el) {
    const i = Number(el.dataset.index);
    const j = i + Number(el.dataset.dir);
    const list = S.draft.presets;
    [list[i], list[j]] = [list[j], list[i]];
    render();
  },
  'reset-effect'(el) {
    S.draft.effects[el.dataset.name] = clone(S.defaults.effects[el.dataset.name]);
    const openName = el.dataset.name;
    render();
    document.querySelector(`#settingsBody canvas[data-preview="${openName}"]`)?.closest('details')?.setAttribute('open', '');
  },
  'reset-section'(el) {
    const keys = el.dataset.section === 'hardware' ? HARDWARE_KEYS : [el.dataset.section];
    keys.forEach(k => { S.draft[k] = clone(S.defaults[k]); });
    render();
    toast('Defaults loaded. Press Save to keep them.', 'info');
  },
  async 'scan-ports'(el) {
    el.disabled = true;
    try {
      S.ports = (await api('GET', '/api/ports')).ports;
    } catch (err) {
      toast(err.message);
    }
    render();
  },
  async reconnect(el) {
    el.disabled = true;
    try {
      const data = await api('POST', '/api/reconnect', {});
      toast(`Reconnected on ${data.status.port}`, 'success');
    } catch (err) {
      toast(err.message);
    }
    render();
  },
  'check-updates'(el) {
    el.disabled = true;
    el.textContent = 'Checking...';
    loadUpdateStatus(true);
  },
  async 'pull-update'(el) {
    await ctx.pullUpdate(el);
    loadUpdateStatus();
  },
  async 'factory-reset'() {
    if (!confirm('Reset ALL settings (colors, effects, hardware) to factory defaults?')) return;
    try {
      const data = await api('POST', '/api/config/reset', {});
      S.saved = clone(data.config);
      S.draft = clone(data.config);
      S.errors = [];
      ctx.onSaved(data.config);
      toast('All settings reset to defaults', 'success');
      if (data.warning) toast(data.warning);
    } catch (err) {
      toast(err.message);
    }
    render();
  },
};

// --- Wiring ------------------------------------------------------------------------

export function initSettings(callbacks) {
  ctx = callbacks;
  const body = $('settingsBody');

  $('openSettings').addEventListener('click', () => openDrawer());
  document.querySelectorAll('[data-settings-close]').forEach(el => el.addEventListener('click', closeDrawer));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.open) closeDrawer();
  });

  $('settingsTabs').addEventListener('click', e => {
    const tab = e.target.closest('[data-tab]');
    if (!tab) return;
    S.tab = tab.dataset.tab;
    render();
    body.scrollTop = 0;
  });

  $('settingsSave').addEventListener('click', save);
  $('settingsDiscard').addEventListener('click', () => {
    S.draft = clone(S.saved);
    S.errors = [];
    render();
  });

  body.addEventListener('input', e => {
    const el = e.target;
    if (!el.dataset.path) return;
    setPath(S.draft, el.dataset.path, readInput(el));

    // Keep paired controls (slider + number box) in sync.
    body.querySelectorAll(`[data-path="${el.dataset.path}"]`).forEach(other => {
      if (other !== el && other.type !== 'color') other.value = el.value;
      if (other.type === 'range') {
        other.style.setProperty('--fill', `${((other.value - other.min) / (other.max - other.min)) * 100}%`);
      }
    });
    updateFooter();
  });

  body.addEventListener('change', e => {
    if (e.target.dataset.path && 'rerender' in e.target.dataset) render();
  });

  body.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (el && actions[el.dataset.action]) {
      e.preventDefault();
      actions[el.dataset.action](el);
    }
  });
}
