// ---------------------------------------------------------------------------
// util.js - small helpers shared by the dashboard and the Settings drawer.
// ---------------------------------------------------------------------------

export const EFFECTS = window.GGEffects.CATALOG;

export function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function rgbToHex({ r, g, b }) {
  return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function sameColor(a, b) {
  return a.r === b.r && a.g === b.g && a.b === b.b;
}

export function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// "16:30" -> "4:30 PM"
export function formatTime12(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// A control being actively dragged/edited shouldn't get clobbered by a
// status poll landing mid-gesture.
export function isFocused(el) {
  return document.activeElement === el;
}

// Swap every <i data-lucide="..."> placeholder for its SVG icon. Done by hand
// rather than lucide.createIcons(), which also re-renders every SVG it has
// already produced (they keep the data-lucide attribute).
export function refreshIcons() {
  const lucide = window.lucide;
  if (!lucide) return;
  document.querySelectorAll('i[data-lucide]').forEach(el => {
    const name = el.dataset.lucide;
    const node = lucide.icons[name.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase())];
    if (!node) return;
    const svg = lucide.createElement(node);
    svg.setAttribute('class', `lucide lucide-${name} ${el.getAttribute('class') || ''}`);
    svg.setAttribute('aria-hidden', 'true');
    el.replaceWith(svg);
  });
}

export function icon(name, cls = 'size-4') {
  return `<i data-lucide="${name}" class="${cls}"></i>`;
}

// --- Toasts ------------------------------------------------------------------

export function toast(message, type = 'error') {
  const styles = {
    error: ['bg-rose-500/95 ring-rose-300/40', 'circle-alert'],
    success: ['bg-brand-500/95 ring-brand-200/40', 'circle-check'],
    info: ['bg-night-600/95 ring-white/15', 'info'],
  };
  const [cls, iconName] = styles[type] || styles.error;
  const el = document.createElement('div');
  el.className = `${cls} animate-toast-in flex items-start gap-2.5 rounded-xl px-4 py-3 text-sm text-white shadow-2xl ring-1 backdrop-blur`;
  el.innerHTML = `${icon(iconName, 'size-4 mt-0.5 shrink-0')}<span class="whitespace-pre-line"></span>`;
  el.querySelector('span').textContent = message;
  document.getElementById('toasts').appendChild(el);
  refreshIcons();
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 4000);
}

// --- Networking ----------------------------------------------------------------

// Every mutating route returns the fresh DMX status; anyone interested
// (the dashboard) registers here to receive it.
let statusListener = () => {};
export function onStatus(fn) {
  statusListener = fn;
}

export async function api(method, url, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (data.status && typeof data.status.connected === 'boolean') statusListener(data.status);
    if (!res.ok) {
      const error = new Error(data.error || `Request failed (${res.status})`);
      error.data = data;
      throw error;
    }
    return data;
  } catch (err) {
    if (err instanceof TypeError) throw new Error('Network error - is the server running?');
    throw err;
  }
}

// Same as api() but reports failures as a toast and returns null.
export async function send(method, url, body) {
  try {
    return await api(method, url, body);
  } catch (err) {
    toast(err.message);
    return null;
  }
}

// For sliders/pickers that fire dozens of events a second: only one request
// in flight at a time, and only the newest value is sent once it finishes.
export function latestOnly(fn) {
  let busy = false;
  let pending = null;
  return async function run(...args) {
    if (busy) {
      pending = args;
      return;
    }
    busy = true;
    try {
      await fn(...args);
    } finally {
      busy = false;
      if (pending) {
        const next = pending;
        pending = null;
        run(...next);
      }
    }
  };
}

// --- Effect preview strip ------------------------------------------------------

// Draw a row of bars (colors keyed 1..count) onto a canvas, sized for the
// device pixel ratio. Used by effect tiles and the Settings previews.
export function drawStrip(canvas, colors, count) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const gap = count > 30 ? 1 : 2;
  const barW = (w - gap * (count - 1)) / count;
  for (let id = 1; id <= count; id++) {
    const c = colors[id] || { r: 0, g: 0, b: 0 };
    ctx.fillStyle = `rgb(${c.r},${c.g},${c.b})`;
    const x = (id - 1) * (barW + gap);
    if (ctx.roundRect) {
      ctx.beginPath();
      ctx.roundRect(x, 0, barW, h, Math.min(3, barW / 2));
      ctx.fill();
    } else {
      ctx.fillRect(x, 0, barW, h);
    }
  }
}
