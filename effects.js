// ---------------------------------------------------------------------------
// effects.js
//
// Pure color-generator functions for animated lighting effects, plus the
// metadata (label, description, tunable parameters) the Settings menu uses to
// build its forms and the server uses to validate them.
//
// Each render function takes (elapsedSeconds, fixtureCount, options) and
// returns { [fixtureId]: {r,g,b} } - no side effects, no DMX/state knowledge.
// dmxController.js calls one of these on a timer and streams the result out
// as a regular frame.
//
// This file is shared: Node loads it with require(), and the browser loads
// the exact same file (served at /shared/effects.js) as window.GGEffects to
// render phase-matched previews on the dashboard. Keep it dependency-free.
//
// Adding an effect: add an entry to CATALOG below and a matching default
// options object to config.js's `effects` section. The dashboard, Settings
// menu and schedule picker all pick it up automatically.
// ---------------------------------------------------------------------------

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.GGEffects = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  function lerp(a, b, t) {
    return Math.round(a + (b - a) * t);
  }

  function lerpColor(a, b, t) {
    return { r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) };
  }

  function frac(x) {
    return x - Math.floor(x);
  }

  // Deterministic 0..1 pseudo-random from two integers. Used instead of
  // Math.random() so the server and every browser preview agree on which bar
  // sparkles when, given the same elapsed time.
  function hash01(a, b) {
    let h = (a * 374761393 + b * 668265263) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967295;
  }

  function mapBars(fixtureCount, fn) {
    const colors = {};
    for (let id = 1; id <= fixtureCount; id++) colors[id] = fn(id - 1);
    return colors;
  }

  // Reusable parameter definitions.
  const P = {
    period: (label = 'Cycle time') => ({ key: 'periodSeconds', label, type: 'number', min: 0.5, max: 120, step: 0.5, unit: 's', hint: 'Lower = faster' }),
    color: (key, label) => ({ key, label, type: 'color' }),
  };

  const CATALOG = {
    // Bright highlight sweeps linearly back and forth across the bars in
    // physical order (bar 1 -> bar N -> bar 1 -> ...), fading between a base
    // blue and a highlight blue as it passes each bar - a "Cylon scanner" in
    // shades of blue.
    blueWave: {
      label: 'Blue Wave',
      description: 'A bright highlight sweeps back and forth across the bars.',
      params: [
        P.period('Sweep time'),
        { key: 'width', label: 'Highlight width', type: 'number', min: 0.5, max: 64, step: 0.5, unit: 'bars' },
        P.color('colorA', 'Base color'),
        P.color('colorB', 'Highlight color'),
      ],
      render(elapsedSeconds, fixtureCount, { periodSeconds, width, colorA, colorB }) {
        const cycle = frac(elapsedSeconds / periodSeconds); // 0..1
        const triangle = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2; // 0 -> 1 -> 0, linear
        const position = triangle * (fixtureCount - 1); // bar index of the highlight's center
        return mapBars(fixtureCount, i => {
          const t = Math.max(0, 1 - Math.abs(i - position) / width);
          return lerpColor(colorA, colorB, t);
        });
      },
    },

    // Every bar slowly fades together between a dim and a bright blue.
    blueBreathe: {
      label: 'Blue Breathe',
      description: 'All bars slowly fade in and out together. Calm and chill.',
      params: [P.period('Breath time'), P.color('colorA', 'Dim color'), P.color('colorB', 'Bright color')],
      render(elapsedSeconds, fixtureCount, { periodSeconds, colorA, colorB }) {
        const t = (1 - Math.cos(2 * Math.PI * frac(elapsedSeconds / periodSeconds))) / 2;
        const color = lerpColor(colorA, colorB, t);
        return mapBars(fixtureCount, () => ({ ...color }));
      },
    },

    // Smooth sine wave that keeps rolling in one direction, like swell.
    oceanRipple: {
      label: 'Ocean Ripple',
      description: 'Smooth waves of blue roll continuously down the line.',
      params: [
        P.period('Wave time'),
        { key: 'wavelength', label: 'Wave length', type: 'number', min: 2, max: 64, step: 1, unit: 'bars' },
        P.color('colorA', 'Trough color'),
        P.color('colorB', 'Crest color'),
      ],
      render(elapsedSeconds, fixtureCount, { periodSeconds, wavelength, colorA, colorB }) {
        const phase = elapsedSeconds / periodSeconds;
        return mapBars(fixtureCount, i => {
          const t = (1 + Math.sin(2 * Math.PI * (i / wavelength - phase))) / 2;
          return lerpColor(colorA, colorB, t);
        });
      },
    },

    // A bright head races from bar 1 to the last bar with a fading tail,
    // exits, then comes around again.
    cometChase: {
      label: 'Comet Chase',
      description: 'A bright comet with a fading tail races down the bars.',
      params: [
        P.period('Lap time'),
        { key: 'tailLength', label: 'Tail length', type: 'number', min: 1, max: 64, step: 1, unit: 'bars' },
        P.color('colorA', 'Background color'),
        P.color('colorB', 'Comet color'),
      ],
      render(elapsedSeconds, fixtureCount, { periodSeconds, tailLength, colorA, colorB }) {
        const head = frac(elapsedSeconds / periodSeconds) * (fixtureCount + tailLength);
        return mapBars(fixtureCount, i => {
          const behind = head - i; // how far the head has already travelled past this bar
          const t = behind < 0 ? 0 : Math.max(0, 1 - behind / tailLength);
          return lerpColor(colorA, colorB, t * t);
        });
      },
    },

    // Deep blue base with random bars flashing icy white and fading back.
    iceSparkle: {
      label: 'Ice Sparkle',
      description: 'Random bars twinkle icy white over a deep blue base.',
      params: [
        { key: 'sparkleSeconds', label: 'Twinkle length', type: 'number', min: 0.2, max: 10, step: 0.1, unit: 's', hint: 'Lower = faster' },
        { key: 'density', label: 'Amount', type: 'number', min: 5, max: 100, step: 5, unit: '%' },
        P.color('colorA', 'Base color'),
        P.color('colorB', 'Sparkle color'),
      ],
      render(elapsedSeconds, fixtureCount, { sparkleSeconds, density, colorA, colorB }) {
        return mapBars(fixtureCount, i => {
          // Each bar runs on its own offset clock so twinkles don't line up.
          const local = elapsedSeconds / sparkleSeconds + hash01(i, 7919);
          const slot = Math.floor(local);
          const lit = hash01(i, slot) < density / 100;
          const t = lit ? Math.pow(1 - frac(local), 2) : 0;
          return lerpColor(colorA, colorB, t);
        });
      },
    },

    // Rings of light burst out from the middle bar toward both ends.
    blueBurst: {
      label: 'Blue Burst',
      description: 'Pulses of light burst out from the center to both ends.',
      params: [
        P.period('Pulse time'),
        { key: 'width', label: 'Pulse width', type: 'number', min: 0.5, max: 32, step: 0.5, unit: 'bars' },
        P.color('colorA', 'Base color'),
        P.color('colorB', 'Pulse color'),
      ],
      render(elapsedSeconds, fixtureCount, { periodSeconds, width, colorA, colorB }) {
        const center = (fixtureCount - 1) / 2;
        const radius = frac(elapsedSeconds / periodSeconds) * (center + width * 2) - width;
        return mapBars(fixtureCount, i => {
          const t = Math.max(0, 1 - Math.abs(Math.abs(i - center) - radius) / width);
          return lerpColor(colorA, colorB, t);
        });
      },
    },

    // Slowly scrolling three-color gradient - northern lights in blue.
    aurora: {
      label: 'Aurora',
      description: 'A slow, flowing gradient through three shades of blue.',
      params: [
        P.period('Flow time'),
        { key: 'spread', label: 'Color bands', type: 'number', min: 0.25, max: 4, step: 0.25, hint: 'How many color loops fit across the bars' },
        P.color('color1', 'Color 1'),
        P.color('color2', 'Color 2'),
        P.color('color3', 'Color 3'),
      ],
      render(elapsedSeconds, fixtureCount, { periodSeconds, spread, color1, color2, color3 }) {
        const stops = [color1, color2, color3];
        const phase = elapsedSeconds / periodSeconds;
        return mapBars(fixtureCount, i => {
          const u = frac((i / Math.max(1, fixtureCount)) * spread - phase) * stops.length;
          const k = Math.floor(u);
          const t = (1 - Math.cos(Math.PI * (u - k))) / 2; // eased blend between neighbours
          return lerpColor(stops[k % stops.length], stops[(k + 1) % stops.length], t);
        });
      },
    },
  };

  // Plain name -> render function map, matching the old module shape.
  const renderers = {};
  for (const [name, def] of Object.entries(CATALOG)) renderers[name] = def.render;

  return { CATALOG, renderers, names: Object.keys(CATALOG) };
});
