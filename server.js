// ---------------------------------------------------------------------------
// server.js - Express app exposing the DMX control API and serving the
// static frontend from /public.
// ---------------------------------------------------------------------------

const express = require('express');
const path = require('path');
const os = require('os');
const { SerialPort } = require('serialport');
const settings = require('./settings');
const { CATALOG } = require('./effects');
const DmxController = require('./dmxController');
const gitUpdater = require('./gitUpdater');
const scheduleManager = require('./scheduleManager');

const { config } = settings;
const app = express();
const controller = new DmxController();

scheduleManager.start(controller);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Frontend assets served straight out of node_modules / the project root,
// so the dashboard works fully offline (no CDNs) and the browser runs the
// exact same effects.js as the server for its previews.
const nodeModules = path.join(__dirname, 'node_modules');
app.use('/vendor/lucide', express.static(path.join(nodeModules, 'lucide', 'dist', 'umd')));
app.use('/vendor/fonts/rajdhani', express.static(path.join(nodeModules, '@fontsource', 'rajdhani')));
app.use('/vendor/fonts/inter', express.static(path.join(nodeModules, '@fontsource-variable', 'inter')));
app.get('/shared/effects.js', (req, res) => res.sendFile(path.join(__dirname, 'effects.js')));

function isValidRgb(body) {
  if (!body || typeof body !== 'object') return false;
  const { r, g, b } = body;
  return [r, g, b].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 255);
}

// GET /api/status - connection state, current fixture colors, brightness,
// and the name of any running effect (null if none).
app.get('/api/status', (req, res) => {
  res.json(controller.getStatus());
});

// POST /api/color/all { r, g, b } - set every bar to the same color.
app.post('/api/color/all', (req, res) => {
  if (!isValidRgb(req.body)) {
    return res.status(400).json({ error: 'Body must be { r, g, b } with each 0-255.' });
  }
  controller.setAll(req.body);
  res.json({ ok: true, status: controller.getStatus() });
});

// POST /api/color/fixture/:id { r, g, b } - set a single bar.
app.post('/api/color/fixture/:id', (req, res) => {
  if (!isValidRgb(req.body)) {
    return res.status(400).json({ error: 'Body must be { r, g, b } with each 0-255.' });
  }
  const fixtureId = Number(req.params.id);
  if (!Number.isInteger(fixtureId) || fixtureId < 1 || fixtureId > config.fixtureCount) {
    return res.status(404).json({ error: `Unknown fixture ${req.params.id}` });
  }
  controller.setFixture(fixtureId, req.body);
  res.json({ ok: true, status: controller.getStatus() });
});

// POST /api/brightness { value } - value is 0..1, scales whatever colors
// are currently set on top of.
app.post('/api/brightness', (req, res) => {
  const { value } = req.body || {};
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    return res.status(400).json({ error: 'Body must be { value } with 0 <= value <= 1.' });
  }
  controller.setBrightness(value);
  res.json({ ok: true, status: controller.getStatus() });
});

// POST /api/blackout - immediately zero every channel.
app.post('/api/blackout', (req, res) => {
  controller.blackout();
  res.json({ ok: true, status: controller.getStatus() });
});

// POST /api/effect/start { name } - start an animated effect (see effects.js
// / config.js's `effects` defaults). Overrides whatever static color was
// showing; any manual color change (master/fixture/preset) cancels it.
app.post('/api/effect/start', (req, res) => {
  const { name } = req.body || {};
  try {
    controller.startEffect(name);
    res.json({ ok: true, status: controller.getStatus() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// POST /api/effect/stop - stop any running effect and restore the last
// static color.
app.post('/api/effect/stop', (req, res) => {
  controller.stopEffect();
  controller.pushFrame();
  res.json({ ok: true, status: controller.getStatus() });
});

// POST /api/reconnect - re-scan for the FTDI USB-DMX cable and reopen the
// universe. Lets staff recover from a bumped/replugged cable from the web
// UI, without needing to restart the server.
app.post('/api/reconnect', async (req, res) => {
  try {
    const port = await controller.reconnect();
    console.log(`[dmx] reconnected on ${port}`);
    res.json({ ok: true, status: controller.getStatus() });
  } catch (err) {
    console.error(`[dmx] reconnect failed: ${err.message}`);
    res.status(503).json({ error: err.message, status: controller.getStatus() });
  }
});

// GET /api/config - the live settings plus the factory defaults (so the
// Settings menu can offer per-section "reset to default").
app.get('/api/config', (req, res) => {
  res.json({ config, defaults: settings.getDefaults() });
});

// Push a settings change out to the hardware: re-layout the frame if the
// bar count / channel map changed, reconnect if the DMX port/rate changed.
// A failed reconnect doesn't undo the save - it's reported as a warning so
// staff can fix the port and try again.
async function applySettingsChange(changed) {
  if (changed.dmx) {
    try {
      const port = await controller.reconnect();
      console.log(`[dmx] reconnected on ${port} after settings change`);
    } catch (err) {
      console.error(`[dmx] reconnect after settings change failed: ${err.message}`);
      return `Saved, but could not connect to the DMX cable: ${err.message}`;
    }
  }
  if (changed.layout) controller.applyLayoutChange();
  return null;
}

// PUT /api/config { config } - validate, save to settings.json and apply.
app.put('/api/config', async (req, res) => {
  let changed;
  try {
    changed = settings.save((req.body || {}).config);
  } catch (err) {
    return res.status(400).json({ error: err.message, errors: err.errors || [err.message] });
  }
  const warning = await applySettingsChange(changed);
  res.json({ ok: true, config, warning, status: controller.getStatus() });
});

// POST /api/config/reset - delete settings.json and go back to config.js.
app.post('/api/config/reset', async (req, res) => {
  const warning = await applySettingsChange(settings.reset());
  res.json({ ok: true, config, warning, status: controller.getStatus() });
});

// GET /api/ports - serial ports currently visible, for the COM port picker
// in Settings > Hardware. Only runs when staff click "Scan", never on a timer
// (see README: polling SerialPort.list() starves the DMX write loop).
app.get('/api/ports', async (req, res) => {
  try {
    const ports = await SerialPort.list();
    res.json({
      ports: ports.map(p => ({
        path: p.path,
        manufacturer: p.manufacturer || null,
        vendorId: p.vendorId || null,
        isDmx: (p.vendorId || '').toLowerCase() === config.dmx.ftdiVendorId,
      })),
      current: controller.portPath,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/update/status - last-known git status (branch, local/remote
// commit, ahead/behind counts). Never hits the network itself - just serves
// whatever the periodic/manual check last found, so the dashboard can poll
// it cheaply and often.
app.get('/api/update/status', (req, res) => {
  res.json(gitUpdater.getStatus());
});

// POST /api/update/check - force an immediate `git fetch` + recompute
// (the "Check now" path; also runs automatically every 30 minutes and once
// at startup).
app.post('/api/update/check', async (req, res) => {
  const state = await gitUpdater.checkNow();
  res.json(state);
});

// GET /api/schedule - current schedule config + open/closed state.
app.get('/api/schedule', (req, res) => {
  res.json(scheduleManager.getStatus());
});

// POST /api/schedule { enabled?, hours? } - update schedule settings.
// hours: { "0": { open: "HH:MM", close: "HH:MM" }, ... } (keys 0-6 = Sun-Sat).
function isValidTime(str) {
  return typeof str === 'string' && /^([01]?\d|2[0-3]):[0-5]\d$/.test(str);
}

app.post('/api/schedule', (req, res) => {
  const body = req.body || {};

  if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled must be a boolean.' });
  }

  if (body.openEffect !== undefined && !CATALOG[body.openEffect]) {
    return res.status(400).json({ error: `Unknown effect "${body.openEffect}".` });
  }

  if (body.hours !== undefined) {
    for (const [day, times] of Object.entries(body.hours)) {
      const d = Number(day);
      if (!Number.isInteger(d) || d < 0 || d > 6) {
        return res.status(400).json({ error: `Invalid day key: ${day}` });
      }
      if (!times || typeof times !== 'object' || !isValidTime(times.open) || !isValidTime(times.close)) {
        return res.status(400).json({ error: `Day ${day}: open and close must be HH:MM strings.` });
      }
    }
  }

  const updated = scheduleManager.updateSchedule(body);
  res.json({ ok: true, ...updated });
});

// POST /api/update/pull - fast-forward pull from the remote. Refuses if
// there are uncommitted local changes or the pull can't fast-forward.
// Pulling new code does NOT restart the server - Node won't pick up file
// changes on a running process, so the response/UI should make clear a
// manual restart (re-run start.bat) is still needed.
app.post('/api/update/pull', async (req, res) => {
  try {
    const result = await gitUpdater.pull();
    res.json({ ok: true, output: result.output, status: result.state });
  } catch (err) {
    res.status(500).json({ error: err.message, status: gitUpdater.getStatus() });
  }
});

const PORT = process.env.PORT || 3000;
// Explicit 0.0.0.0 rather than relying on Node's default, so this reliably
// answers on every network interface - not just localhost. That's what
// makes it reachable from another device on the LAN (a phone, a second PC,
// a Pi) via this machine's actual IP instead of only from itself.
const HOST = '0.0.0.0';

// Every non-internal IPv4 address this machine currently has, so the
// startup log can print the actual URL(s) to hand out - "use the LAN IP"
// is useless advice if nothing tells you what that IP is.
function lanAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push({ name, address: iface.address });
      }
    }
  }
  return addresses;
}

async function start() {
  try {
    const port = await controller.connect();
    console.log(`[dmx] connected on ${port} @ ${config.dmx.refreshRateHz}fps`);
  } catch (err) {
    console.error(`[dmx] failed to connect: ${err.message}`);
    console.error('[dmx] server will still start, but /api/status will report disconnected until this is fixed.');
  }

  gitUpdater.startAutoCheck();

  app.listen(PORT, HOST, () => {
    console.log('ggLight server listening:');
    console.log(`  http://localhost:${PORT}  (this machine only)`);
    const addresses = lanAddresses();
    if (addresses.length) {
      addresses.forEach(({ name, address }) => {
        console.log(`  http://${address}:${PORT}  (${name} - use this from other devices)`);
      });
    } else {
      console.log('  No LAN network interface detected - other devices on the network won\'t be able to reach this.');
    }
  });
}

start();
