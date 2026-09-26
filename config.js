// ---------------------------------------------------------------------------
// config.js - FACTORY DEFAULTS
//
// Staff should change these from the dashboard's Settings menu (gear icon),
// not by editing this file. Settings saved from the app are written to
// settings.json (gitignored) and layered on top of these defaults by
// settings.js - so pulling an update never conflicts with local tweaks, and
// "Reset to defaults" in the app brings back exactly what's below.
// ---------------------------------------------------------------------------

module.exports = {
  // -------------------------------------------------------------------------
  // DMX interface (DSD TECH SH-RS09B / Enttec Open DMX USB clone, FTDI FT232R)
  // -------------------------------------------------------------------------
  dmx: {
    // FTDI's USB vendor ID. Used to auto-detect the DMX cable's serial port
    // at startup. This is the correct ID for genuine Enttec Open DMX USB
    // interfaces AND FTDI-chip clones like the SH-RS09B.
    ftdiVendorId: '0403',

    // Manual override: if auto-detect fails (e.g. more than one FTDI device
    // is plugged in, or detection picks the wrong one), set this to the
    // exact COM port name and it will be used instead of auto-detect.
    // Example: 'COM5'
    manualPort: null,

    // Universe name used internally by the `dmx` npm package. No need to
    // change this unless you're adding a second DMX universe/interface.
    universeName: 'cafeUniverse',

    // DMX refresh rate in frames per second. Open DMX USB is a "dumb"
    // interface with no onboard timing generator - the driver has to
    // continuously resend the full frame (with break signal) or the bars
    // will flicker or blank out. Valid range is roughly 21-44 fps; 30 is a
    // safe, standard choice. This is passed straight to the `dmx` package's
    // enttec-open-usb-dmx driver as `dmx_speed`.
    refreshRateHz: 21,
  },

  // -------------------------------------------------------------------------
  // Fixtures: 20x ENDYSHOW 60W RGB DMX pixel bars, daisy-chained on one line,
  // each set to 8-channel mode via its onboard menu (NOT simple 3-channel -
  // these bars pack a master dimmer, strobe, and program/mode/speed/
  // background-color channels in alongside R/G/B).
  //
  //   Bar N's DMX start address = 1 + (N - 1) * 8
  //   Bar 1  -> start address 1
  //   Bar 2  -> start address 9
  //   Bar 3  -> start address 17
  //   ...
  //   Bar 20 -> start address 153 (channels 153-160)
  //
  // 20 bars * 8 channels = 160 channels used, well under the 512 DMX limit.
  // -------------------------------------------------------------------------
  fixtureCount: 20,
  channelsPerFixture: 8,

  // -------------------------------------------------------------------------
  // Per-fixture channel layout, reconstructed from the bar's onboard
  // 8-channel-mode menu. Offsets are 0-indexed within each fixture's
  // 8-channel block - add to a fixture's start address to get the absolute
  // DMX channel (e.g. bar 2's Red = 9 + channelRoles.r = 9 + 2 = 11).
  //
  //   CH1 (offset 0) Master Dimmer        0-255
  //   CH2 (offset 1) Strobe               000-009 off/steady, 010-255 speed
  //   CH3 (offset 2) Red                  0-255 (0-100%)
  //   CH4 (offset 3) Green                0-255 (0-100%)
  //   CH5 (offset 4) Blue                 0-255 (0-100%)
  //   CH6 (offset 5) Mode/program select  000-002 static color (no built-in
  //                                       pattern/auto-run/sound-reactive
  //                                       mode), higher values pick one of
  //                                       67 patterns / auto-run / 3 sound
  //                                       modes instead - AVOID those, they
  //                                       override R/G/B with a built-in
  //                                       program (this is almost certainly
  //                                       why colors looked wrong before:
  //                                       wrong addressing was letting
  //                                       neighboring bars' data land on
  //                                       this channel by accident).
  //   CH7 (offset 6) Auto-program speed   irrelevant while CH6 is static
  //   CH8 (offset 7) Effect background color - irrelevant while CH6 is static
  //
  // IMPORTANT: double check this against your bar's actual onboard menu. If
  // it doesn't match, fix the offsets/values below - everything else in the
  // app reads addressing from here.
  channelRoles: {
    dimmer: 0,
    strobe: 1,
    r: 2,
    g: 3,
    b: 4,
    mode: 5,
    speed: 6,
    background: 7,
  },

  // Fixed values sent on every frame for every non-RGB channel, to force
  // static/manual DMX color mode and keep strobe/auto-patterns/sound
  // reactivity turned off. dimmer is held at max (255) since brightness is
  // instead handled in software by scaling R/G/B before sending - see
  // dmxController.js pushFrame().
  staticChannelValues: {
    dimmer: 255,
    strobe: 0,
    mode: 0,
    speed: 0,
    background: 0,
  },

  // -------------------------------------------------------------------------
  // Quick-color buttons shown on the dashboard.
  // -------------------------------------------------------------------------
  presets: [
    { name: 'GG Blue', r: 72, g: 185, b: 255 },
    { name: 'Deep Blue', r: 0, g: 40, b: 255 },
    { name: 'Royal Blue', r: 20, g: 80, b: 220 },
    { name: 'Sky Blue', r: 60, g: 150, b: 255 },
    { name: 'Ice Blue', r: 150, g: 210, b: 255 },
    { name: 'Cyan', r: 0, g: 255, b: 255 },
    { name: 'Purple', r: 150, g: 0, b: 220 },
    { name: 'Red', r: 255, g: 0, b: 0 },
    { name: 'White', r: 255, g: 255, b: 255 },
  ],

  // -------------------------------------------------------------------------
  // Software animated effects (see effects.js for the actual color-generator
  // functions and what each option means). These are computed by this app and
  // streamed as regular static-color frames - not the fixture's own built-in
  // CH6 auto-programs, which stay disabled (see staticChannelValues.mode
  // above). Every effect in effects.js needs a defaults entry here.
  // -------------------------------------------------------------------------
  effects: {
    // Bright highlight sweeps linearly back and forth across the bars in
    // physical order (bar 1 -> bar 20 -> bar 1 -> ...), fading between a
    // base blue and a brighter highlight blue as it passes each bar.
    blueWave: {
      periodSeconds: 6, // time for one full sweep across all bars and back
      width: 5, // how many bars wide the bright highlight is
      colorA: { r: 0, g: 123, b: 255 }, // base deep blue
      colorB: { r: 0, g: 40, b: 255 }, // highlight ice blue
    },
    blueBreathe: {
      periodSeconds: 8,
      colorA: { r: 0, g: 10, b: 60 },
      colorB: { r: 72, g: 185, b: 255 },
    },
    oceanRipple: {
      periodSeconds: 5,
      wavelength: 10,
      colorA: { r: 0, g: 20, b: 140 },
      colorB: { r: 0, g: 200, b: 255 },
    },
    cometChase: {
      periodSeconds: 3,
      tailLength: 6,
      colorA: { r: 0, g: 8, b: 50 },
      colorB: { r: 120, g: 210, b: 255 },
    },
    iceSparkle: {
      sparkleSeconds: 1.5,
      density: 30,
      colorA: { r: 0, g: 30, b: 180 },
      colorB: { r: 200, g: 240, b: 255 },
    },
    blueBurst: {
      periodSeconds: 2.5,
      width: 3,
      colorA: { r: 0, g: 15, b: 90 },
      colorB: { r: 72, g: 185, b: 255 },
    },
    aurora: {
      periodSeconds: 12,
      spread: 1,
      color1: { r: 0, g: 40, b: 255 },
      color2: { r: 0, g: 200, b: 255 },
      color3: { r: 90, g: 60, b: 255 },
    },
  },
};
