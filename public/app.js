// ---------------------------------------------------------------------------
// app.js - plain vanilla JS frontend. No build step, no framework.
// ---------------------------------------------------------------------------

const PRESETS = [
  { name: 'Deep Blue', r: 0, g: 40, b: 255 },
  { name: 'Royal Blue', r: 20, g: 80, b: 220 },
  { name: 'Sky Blue', r: 60, g: 150, b: 255 },
  { name: 'Ice Blue', r: 150, g: 210, b: 255 },
  { name: 'White', r: 255, g: 255, b: 255 },
  { name: 'Purple', r: 150, g: 0, b: 220 },
  { name: 'Red', r: 255, g: 0, b: 0 },
  { name: 'Cyan', r: 0, g: 255, b: 255 },
  { name: 'Off', r: 0, g: 0, b: 0 },
];

// Must match the effect names registered in effects.js / config.js's
// `effects` section.
const EFFECTS = [
  { name: 'blueWave', label: 'Blue Wave' },
];

// Populated once the fixture cards are built, so status polls can find
// and update the right <input type="color"> without rebuilding the DOM.
let fixturePickers = {};
let effectButtons = {};
let uiBuilt = false;

// Set by applyStatus() whenever an effect is running; read by the
// requestAnimationFrame loop below to render a phase-matched preview on the
// dashboard's own color swatches, mirroring what's actually happening on
// the physical bars.
let activeEffect = null;

// --- Effect rendering (dashboard preview) -----------------------------------
// Mirrors effects.js's color-generator functions so the browser can animate
// the same shapes locally at 60fps instead of only updating on each ~3s
// status poll. There's no shared module between server and browser here (no
// build step), so this must be kept in sync by hand if effects.js changes.

function lerpChannel(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function lerpColor(a, b, t) {
  return { r: lerpChannel(a.r, b.r, t), g: lerpChannel(a.g, b.g, t), b: lerpChannel(a.b, b.b, t) };
}

function blueWavePreview(elapsedSeconds, fixtureCount, { periodSeconds, width, colorA, colorB }) {
  const cycle = (elapsedSeconds % periodSeconds) / periodSeconds;
  const triangle = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2;
  const position = triangle * (fixtureCount - 1);

  const colors = {};
  for (let id = 1; id <= fixtureCount; id++) {
    const distance = Math.abs((id - 1) - position);
    const t = Math.max(0, 1 - distance / width);
    colors[id] = lerpColor(colorA, colorB, t);
  }
  return colors;
}

const EFFECT_PREVIEWS = {
  blueWave: blueWavePreview,
};

function renderEffectFrame() {
  if (activeEffect) {
    const renderFn = EFFECT_PREVIEWS[activeEffect.name];
    const fixtureCount = Object.keys(fixturePickers).length;
    if (renderFn && activeEffect.options && fixtureCount) {
      const elapsedSeconds = (Date.now() - activeEffect.startedAt) / 1000;
      const colors = renderFn(elapsedSeconds, fixtureCount, activeEffect.options);

      Object.keys(colors).forEach(id => {
        const picker = fixturePickers[id];
        if (!picker || isFocused(picker)) return;
        const c = colors[id];
        picker.value = rgbToHex(c.r, c.g, c.b);
      });

      const masterPicker = document.getElementById('masterPicker');
      const masterLabel = document.getElementById('masterHexLabel');
      if (!isFocused(masterPicker)) {
        const avg = averageColor(Object.values(colors));
        const hex = rgbToHex(avg.r, avg.g, avg.b);
        masterPicker.value = hex;
        masterLabel.textContent = hex;
      }
    }
  }
  requestAnimationFrame(renderEffectFrame);
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function averageColor(colors) {
  if (!colors.length) return { r: 0, g: 0, b: 0 };
  const sum = colors.reduce((acc, c) => ({ r: acc.r + c.r, g: acc.g + c.g, b: acc.b + c.b }), { r: 0, g: 0, b: 0 });
  return {
    r: Math.round(sum.r / colors.length),
    g: Math.round(sum.g / colors.length),
    b: Math.round(sum.b / colors.length),
  };
}

// A control being actively dragged/edited shouldn't get clobbered by a
// status poll landing mid-gesture.
function isFocused(el) {
  return document.activeElement === el;
}

// --- Toasts ------------------------------------------------------------------

function showToast(message, type = 'error') {
  const container = document.getElementById('toasts');
  const styles = {
    error: 'bg-rose-500/95 text-white ring-1 ring-rose-300/40',
    success: 'bg-teal-500/95 text-white ring-1 ring-teal-300/40',
  };
  const toast = document.createElement('div');
  toast.className = `${styles[type] || styles.error} px-4 py-2.5 rounded-xl shadow-2xl text-sm backdrop-blur`;
  toast.style.animation = 'toastIn 0.2s ease-out';
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// --- Networking ----------------------------------------------------------------

async function postJson(url, body) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (data.status) applyStatus(data.status);
    if (!res.ok) {
      showToast(data.error || `Request failed (${res.status})`);
      return null;
    }
    return data;
  } catch {
    showToast('Network error - is the server running?');
    return null;
  }
}

async function fetchStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    applyStatus(data);
    if (!uiBuilt) {
      buildFixtures(data.fixtures);
      uiBuilt = true;
    }
    return data;
  } catch {
    document.getElementById('statusDot').className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
    document.getElementById('statusText').textContent = 'Server unreachable';
    document.getElementById('reconnectBtn').classList.add('hidden');
    return null;
  }
}

// --- Central UI sync -----------------------------------------------------------
// Every mutating request returns the fresh status, and we poll it too, so
// every color picker always reflects what's actually live on the bars -
// not just whatever the last local click happened to be.

function applyStatus(status) {
  const dot = document.getElementById('statusDot');
  const text = document.getElementById('statusText');
  const reconnectBtn = document.getElementById('reconnectBtn');

  if (status.connected) {
    dot.className = 'w-2.5 h-2.5 rounded-full bg-teal-400';
    text.textContent = `Live on ${status.port}`;
    reconnectBtn.classList.add('hidden');
  } else {
    dot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
    text.textContent = 'Disconnected - check USB-DMX cable';
    reconnectBtn.classList.remove('hidden');
  }

  // While an effect is running, the requestAnimationFrame loop (see
  // renderEffectFrame()) owns the master/fixture swatch previews - syncing
  // them here too from the static (pre-effect) colors would just fight it,
  // snapping swatches back to the wrong color once per poll.
  if (!status.effect) {
    const fixtureColors = Object.values(status.fixtures);

    const masterPicker = document.getElementById('masterPicker');
    const masterLabel = document.getElementById('masterHexLabel');
    if (!isFocused(masterPicker) && fixtureColors.length) {
      const avg = averageColor(fixtureColors);
      const hex = rgbToHex(avg.r, avg.g, avg.b);
      masterPicker.value = hex;
      masterLabel.textContent = hex;
    }

    Object.keys(status.fixtures).forEach(id => {
      const picker = fixturePickers[id];
      if (!picker || isFocused(picker)) return;
      const c = status.fixtures[id];
      picker.value = rgbToHex(c.r, c.g, c.b);
    });
  }

  const brightnessSlider = document.getElementById('brightnessSlider');
  const brightnessLabel = document.getElementById('brightnessLabel');
  if (!isFocused(brightnessSlider)) {
    const pct = Math.round(status.brightness * 100);
    brightnessSlider.value = pct;
    brightnessLabel.textContent = `${pct}%`;
  }

  activeEffect = status.effect
    ? {
        name: status.effect,
        startedAt: status.effectStartedAt,
        options: status.effects && status.effects[status.effect],
      }
    : null;

  EFFECTS.forEach(e => {
    const btn = effectButtons[e.name];
    if (!btn) return;
    const active = status.effect === e.name;
    btn.className = effectButtonClass(active);
    btn.textContent = active ? `■ Stop ${e.label}` : `▶ ${e.label}`;
  });
}

// --- Presets -----------------------------------------------------------------

function buildPresets() {
  const container = document.getElementById('presets');
  PRESETS.forEach(p => {
    const btn = document.createElement('button');
    btn.className = 'flex items-center gap-2 pl-2 pr-3 py-1.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/25 text-sm text-slate-100 transition-colors';
    btn.innerHTML = `<span class="w-4 h-4 rounded-full ring-1 ring-white/25" style="background:${rgbToHex(p.r, p.g, p.b)}"></span>${p.name}`;
    btn.addEventListener('click', () => {
      postJson('/api/color/all', { r: p.r, g: p.g, b: p.b });
    });
    container.appendChild(btn);
  });
}

// --- Master picker -----------------------------------------------------------

function buildMasterPicker() {
  const picker = document.getElementById('masterPicker');
  const label = document.getElementById('masterHexLabel');
  picker.addEventListener('input', () => {
    label.textContent = picker.value;
    const { r, g, b } = hexToRgb(picker.value);
    postJson('/api/color/all', { r, g, b });
  });
}

// --- Brightness ----------------------------------------------------------------

function buildBrightnessSlider() {
  const slider = document.getElementById('brightnessSlider');
  const label = document.getElementById('brightnessLabel');
  slider.addEventListener('input', () => {
    const pct = Number(slider.value);
    label.textContent = `${pct}%`;
    postJson('/api/brightness', { value: pct / 100 });
  });
}

// --- Effects ---------------------------------------------------------------------

function effectButtonClass(active) {
  return active
    ? 'px-4 py-1.5 rounded-full border border-teal-400/50 bg-teal-500/15 text-teal-200 text-sm font-medium shadow-[0_0_18px_-8px_rgba(45,212,191,0.7)] transition-colors'
    : 'px-4 py-1.5 rounded-full border border-white/10 bg-white/5 hover:bg-white/10 hover:border-white/25 text-slate-100 text-sm transition-colors';
}

function buildEffects() {
  const container = document.getElementById('effects');
  EFFECTS.forEach(e => {
    const btn = document.createElement('button');
    btn.className = effectButtonClass(false);
    btn.textContent = `▶ ${e.label}`;
    btn.addEventListener('click', () => {
      const isActive = btn.textContent.startsWith('■');
      if (isActive) {
        postJson('/api/effect/stop', {});
      } else {
        postJson('/api/effect/start', { name: e.name });
      }
    });
    effectButtons[e.name] = btn;
    container.appendChild(btn);
  });
}

// --- Light bars ------------------------------------------------------------------

function buildFixtures(fixtures) {
  const container = document.getElementById('fixtures');
  container.innerHTML = '';
  fixturePickers = {};
  Object.keys(fixtures)
    .map(Number)
    .sort((a, b) => a - b)
    .forEach(id => {
      const c = fixtures[id];
      const initialHex = rgbToHex(c.r, c.g, c.b);

      const card = document.createElement('div');
      card.className = 'group flex flex-col items-center gap-1.5 p-1.5 sm:p-2 rounded-xl border border-white/5 bg-white/[0.03] hover:border-white/15 transition-colors text-[11px] text-slate-500';
      card.innerHTML = `
        <input type="color" value="${initialHex}" class="h-12 sm:h-11 w-full rounded-lg ring-1 ring-white/10 shadow-inner cursor-pointer" />
        <span class="group-hover:text-slate-300 transition-colors">Bar ${id}</span>
      `;
      const picker = card.querySelector('input[type="color"]');
      fixturePickers[id] = picker;
      picker.addEventListener('input', () => {
        const { r, g, b } = hexToRgb(picker.value);
        postJson(`/api/color/fixture/${id}`, { r, g, b });
      });
      container.appendChild(card);
    });
}

// --- Blackout --------------------------------------------------------------------

function buildBlackout() {
  document.getElementById('blackoutBtn').addEventListener('click', () => {
    postJson('/api/blackout', {});
  });
}

// --- Reconnect -------------------------------------------------------------------

function buildReconnect() {
  document.getElementById('reconnectBtn').addEventListener('click', async () => {
    const data = await postJson('/api/reconnect', {});
    if (data && data.ok) {
      showToast(`Reconnected on ${data.status.port}`, 'success');
    }
  });
}

// --- Update checker ----------------------------------------------------------

function applyUpdateStatus(state) {
  const versionText = document.getElementById('versionText');
  if (versionText && state.branch && state.localCommit) {
    versionText.textContent = `${state.branch} @ ${state.localCommit}`;
  }

  const banner = document.getElementById('updateBanner');
  const bannerText = document.getElementById('updateBannerText');
  if (!banner || !bannerText) return;

  if (state.updateAvailable) {
    const commits = state.behind === 1 ? '1 commit' : `${state.behind} commits`;
    bannerText.textContent =
      `Update available - ${commits} behind on ${state.branch} ` +
      `(${state.localCommit} → ${state.remoteCommit}). ` +
      `Pulling requires restarting the server afterward.`;
    banner.classList.remove('hidden');
  } else {
    banner.classList.add('hidden');
  }
}

async function fetchUpdateStatus() {
  try {
    const res = await fetch('/api/update/status');
    const data = await res.json();
    applyUpdateStatus(data);
  } catch {
    // Non-critical background check - fail silently rather than toast-spam
    // staff about something that doesn't affect the lights.
  }
}

function buildUpdateChecker() {
  const btn = document.getElementById('pullUpdateBtn');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Pulling...';
    try {
      const res = await fetch('/api/update/pull', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        showToast('Updated - restart the server (close and re-run start.bat) to load the new code.', 'success');
        applyUpdateStatus(data.status);
      } else {
        showToast(data.error || 'Pull failed', 'error');
      }
    } catch {
      showToast('Network error while pulling update', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Pull Update';
    }
  });

  fetchUpdateStatus();
  setInterval(fetchUpdateStatus, 5 * 60 * 1000); // 5 min - git state changes rarely
}

// --- Schedule ----------------------------------------------------------------

const SCHEDULE_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
let scheduleInputs = {}; // { day: { open: <input>, close: <input> } }
let scheduleBuilt = false;

function buildScheduleTable(hours) {
  // Days 0-3 (Sun-Wed) go in the left table, 4-6 (Thu-Sat) in the right.
  const tbodyA = document.getElementById('scheduleTableBodyA');
  const tbodyB = document.getElementById('scheduleTableBodyB');
  tbodyA.innerHTML = '';
  tbodyB.innerHTML = '';
  scheduleInputs = {};

  for (let day = 0; day < 7; day++) {
    const h = (hours && hours[day]) ? hours[day] : { open: '12:00', close: '02:30' };
    const tbody = day <= 3 ? tbodyA : tbodyB;

    const openInput = document.createElement('input');
    openInput.type = 'time';
    openInput.value = h.open;
    openInput.className = 'w-full min-w-0 bg-slate-800/70 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500/50 transition';

    const closeInput = document.createElement('input');
    closeInput.type = 'time';
    closeInput.value = h.close;
    closeInput.className = 'w-full min-w-0 bg-slate-800/70 border border-white/10 rounded-lg px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/40 focus:border-teal-500/50 transition';

    const tr = document.createElement('tr');
    tr.className = 'border-b border-white/5 hover:bg-white/[0.02] transition-colors';
    tr.innerHTML = `<td class="py-2 pr-2 text-slate-300 text-sm truncate">${SCHEDULE_DAY_NAMES[day]}</td>`;

    const openTd = document.createElement('td');
    openTd.className = 'py-2 pl-2 sm:pl-3';
    openTd.appendChild(openInput);

    const closeTd = document.createElement('td');
    closeTd.className = 'py-2 pl-2 sm:pl-3';
    closeTd.appendChild(closeInput);

    tr.appendChild(openTd);
    tr.appendChild(closeTd);
    tbody.appendChild(tr);

    scheduleInputs[day] = { open: openInput, close: closeInput };
  }
}

function isAnyScheduleInputFocused() {
  return Object.values(scheduleInputs).some(
    ({ open, close }) => document.activeElement === open || document.activeElement === close
  );
}

function applyScheduleStatus(data) {
  const { schedule, isOpen, currentEasternTime } = data;

  const enabledEl = document.getElementById('scheduleEnabled');
  const currentTimeEl = document.getElementById('scheduleCurrentTime');
  const openStatusEl = document.getElementById('scheduleOpenStatus');
  const badge = document.getElementById('scheduleStatusBadge');

  if (!scheduleBuilt || (!isAnyScheduleInputFocused() && schedule && schedule.hours)) {
    buildScheduleTable(schedule && schedule.hours);
    scheduleBuilt = true;
  }

  if (schedule) enabledEl.checked = schedule.enabled;

  if (currentEasternTime) {
    currentTimeEl.textContent = `${currentEasternTime.dayName} ${currentEasternTime.time}`;
  }

  const enabled = schedule && schedule.enabled;
  if (!enabled) {
    openStatusEl.textContent = 'schedule disabled';
    openStatusEl.className = 'text-slate-500';
    badge.textContent = 'Off';
    badge.className = 'text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-white/5';
  } else if (isOpen) {
    openStatusEl.textContent = 'Open';
    openStatusEl.className = 'font-semibold text-teal-300';
    badge.textContent = 'Open';
    badge.className = 'text-xs px-2.5 py-0.5 rounded-full bg-teal-500/15 text-teal-300 border border-teal-400/30';
  } else {
    openStatusEl.textContent = 'Closed';
    openStatusEl.className = 'text-slate-400';
    badge.textContent = 'Closed';
    badge.className = 'text-xs px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-white/5';
  }
}

async function fetchScheduleStatus() {
  try {
    const res = await fetch('/api/schedule');
    if (!res.ok) return;
    const data = await res.json();
    applyScheduleStatus(data);
  } catch {
    // Non-critical; fail silently so the rest of the UI stays functional.
  }
}

function buildSchedule() {
  buildScheduleTable({});

  document.getElementById('scheduleEnabled').addEventListener('change', async (e) => {
    const result = await postJson('/api/schedule', { enabled: e.target.checked });
    if (result) applyScheduleStatus(result);
  });

  document.getElementById('scheduleSaveBtn').addEventListener('click', async () => {
    const hours = {};
    for (let day = 0; day < 7; day++) {
      const inputs = scheduleInputs[day];
      if (!inputs) continue;
      hours[day] = { open: inputs.open.value, close: inputs.close.value };
    }
    const result = await postJson('/api/schedule', { hours });
    if (result) {
      applyScheduleStatus(result);
      showToast('Schedule saved', 'success');
    }
  });

  fetchScheduleStatus();
  // Re-sync current ET time and open/closed status once per minute.
  setInterval(fetchScheduleStatus, 60 * 1000);
}

// --- Init ------------------------------------------------------------------------

async function init() {
  buildPresets();
  buildMasterPicker();
  buildEffects();
  buildBrightnessSlider();
  buildBlackout();
  buildReconnect();
  buildUpdateChecker();
  buildSchedule();

  await fetchStatus();

  setInterval(fetchStatus, 3000);
  requestAnimationFrame(renderEffectFrame);
}

init();
