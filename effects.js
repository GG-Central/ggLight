// ---------------------------------------------------------------------------
// effects.js
//
// Pure color-generator functions for animated lighting effects. Each takes
// (elapsedSeconds, fixtureCount, options) and returns { [fixtureId]: {r,g,b} }
// - no side effects, no DMX/state knowledge. dmxController.js calls one of
// these on a timer and streams the result out as a regular frame. Add new
// effects here and register them in the exports at the bottom; tuning
// values (speed, colors, etc) live in config.js's `effects` section.
// ---------------------------------------------------------------------------

function lerp(a, b, t) {
  return Math.round(a + (b - a) * t);
}

function lerpColor(a, b, t) {
  return { r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) };
}

// Bright highlight sweeps linearly back and forth across the bars in
// physical order (bar 1 -> bar N -> bar 1 -> ...), fading between a base
// blue and a highlight blue as it passes each bar - a "Cylon scanner" in
// shades of blue.
function blueWave(elapsedSeconds, fixtureCount, { periodSeconds, width, colorA, colorB }) {
  const cycle = (elapsedSeconds % periodSeconds) / periodSeconds; // 0..1
  const triangle = cycle < 0.5 ? cycle * 2 : 2 - cycle * 2; // 0 -> 1 -> 0, linear
  const position = triangle * (fixtureCount - 1); // bar index (0-based) of the highlight's center

  const colors = {};
  for (let id = 1; id <= fixtureCount; id++) {
    const distance = Math.abs((id - 1) - position);
    const t = Math.max(0, 1 - distance / width);
    colors[id] = lerpColor(colorA, colorB, t);
  }
  return colors;
}

module.exports = {
  blueWave,
};
