// ---------------------------------------------------------------------------
// server.js - Express app exposing the DMX control API and serving the
// static frontend from /public.
// ---------------------------------------------------------------------------

const express = require('express');
const path = require('path');
const config = require('./config');
const DmxController = require('./dmxController');

const app = express();
const controller = new DmxController();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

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
// / config.js's `effects` section). Overrides whatever static color was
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

const PORT = process.env.PORT || 3000;

async function start() {
  try {
    const port = await controller.connect();
    console.log(`[dmx] connected on ${port} @ ${config.dmx.refreshRateHz}fps`);
  } catch (err) {
    console.error(`[dmx] failed to connect: ${err.message}`);
    console.error('[dmx] server will still start, but /api/status will report disconnected until this is fixed.');
  }

  app.listen(PORT, () => {
    console.log(`ggLight server listening on http://localhost:${PORT}`);
  });
}

start();
