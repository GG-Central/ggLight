# ggLight - DMX Lighting Control

Node.js + Express app to control 20 DMX RGB LED bars over a DSD TECH
SH-RS09B (Enttec Open DMX USB clone, FTDI FT232R) USB-DMX cable.

## Manual hardware setup (do this before running the app)

These steps can't be done from software - they're physical/menu steps on
the bars and cable themselves.

1. **Set each bar to 8-channel mode.** On every one of the 20 ENDYSHOW
   bars, use the onboard menu buttons to select the 8-channel mode (not
   3-channel - these bars pack a master dimmer, strobe, and
   mode/speed/background-color channels in alongside R/G/B). Do this for
   all 20 bars.

   The app is built for this exact channel layout, reconstructed from the
   bar's onboard menu (also documented in `config.js`):

   | Channel | Offset | Function | App behavior |
   |--------:|-------:|----------|---------------|
   | CH1 | 0 | Master Dimmer | held at 255 (full) - brightness is done in software instead |
   | CH2 | 1 | Strobe | held at 0 (off/steady) |
   | CH3 | 2 | Red | live |
   | CH4 | 3 | Green | live |
   | CH5 | 4 | Blue | live |
   | CH6 | 5 | Mode/program select | held at 0 (static color, no built-in patterns/sound-reactive modes) |
   | CH7 | 6 | Auto-program speed | held at 0 (irrelevant while static) |
   | CH8 | 7 | Effect background color | held at 0 (irrelevant while static) |

   **If your bar's menu shows a different layout, this matters a lot** -
   update the channel map in the app's **Settings > Hardware** to match,
   or colors will be wrong again (most likely cause: a stray value lands
   on the mode channel and the bar runs a built-in color-chase/sound
   program instead of showing your chosen RGB).

2. **Set each bar's DMX start address**, via its onboard menu, using this
   formula (also shown as a chart in **Settings > Hardware**):

   `start address = 1 + (bar_number - 1) * 8`

   | Bar # | Start address | Channels used |
   |------:|---------------:|----------|
   | 1  | 1   | 1-8 |
   | 2  | 9   | 9-16 |
   | 3  | 17  | 17-24 |
   | 4  | 25  | 25-32 |
   | 5  | 33  | 33-40 |
   | 6  | 41  | 41-48 |
   | 7  | 49  | 49-56 |
   | 8  | 57  | 57-64 |
   | 9  | 65  | 65-72 |
   | 10 | 73  | 73-80 |
   | 11 | 81  | 81-88 |
   | 12 | 89  | 89-96 |
   | 13 | 97  | 97-104 |
   | 14 | 105 | 105-112 |
   | 15 | 113 | 113-120 |
   | 16 | 121 | 121-128 |
   | 17 | 129 | 129-136 |
   | 18 | 137 | 137-144 |
   | 19 | 145 | 145-152 |
   | 20 | 153 | 153-160 |

   Bar numbering here is **physical daisy-chain order** (bar 1 = nearest
   the DMX-USB adapter). There's no aisle/grouping concept in this app -
   every bar is controlled individually (plus the master picker/presets,
   which hit all of them at once).

3. **Wire the daisy chain**: DMX-USB cable -> bar 1 DMX in -> bar 1 DMX out
   -> bar 2 DMX in -> ... -> bar 20. Terminate the last bar if your bars
   / runs require a DMX terminator (check the ENDYSHOW manual - some
   pixel-bar products need one on long runs, some don't).

4. **Plug in the SH-RS09B USB-DMX cable** before starting the server so
   auto-detect can find it.

5. **Install the FTDI VCP driver** if Windows hasn't already installed one
   for the FT232R chip (it usually auto-installs; if the port never shows
   up in Device Manager under "Ports (COM & LPT)", grab the driver from
   ftdichip.com).

## Software setup

```
npm install
npm start
```

The server listens on every network interface (`0.0.0.0`), not just
localhost. On startup it prints every URL it's actually reachable at,
including the LAN address(es) - use one of those from another device
(phone, second PC, a Pi):

```
ggLight server listening:
  http://localhost:3000  (this machine only)
  http://192.168.1.42:3000  (Wi-Fi - use this from other devices)
```

If another device can't reach it even though the address looks right,
**Windows Firewall is the usual culprit** - it blocks unsolicited inbound
connections by default, especially on a network profile set to "Public"
instead of "Private". Either allow Node.js / port 3000 through Windows
Defender Firewall (Control Panel -> Windows Defender Firewall -> Allow an
app), or set the network to "Private" in Windows network settings.

The server auto-detects the USB-DMX cable by its FTDI vendor ID (0403) at
startup. If you have other FTDI devices plugged in and auto-detect grabs
the wrong one, or auto-detect just fails, open **Settings > Hardware**, press
**Scan**, pick the right COM port and Save - it reconnects immediately.

## Settings (in the app)

Everything that used to be hand-edited in `config.js` is now in the
dashboard's **Settings** menu (gear icon, top right):

- **Colors** - add/rename/reorder/delete the quick-color buttons.
- **Effects** - speed, size and colors for every effect, with live previews.
  Saving updates a running effect instantly.
- **Hardware** - COM port (with a port scanner), refresh rate, number of
  bars, channels per bar, the per-bar channel map and fixed channel values,
  plus a chart of the DMX start address to set on each bar.
- **System** - connection status/reconnect, version + update check, a quick
  guide for new staff, and a factory reset.

How it's stored:

- `config.js` is now the **factory defaults** only.
- Saved settings go to `settings.json` (gitignored, like `state.json`) and
  are layered on top of the defaults by `settings.js`. Because it's
  gitignored, local tweaks never block **Pull Update**.
- Everything is validated server-side; problems are shown in plain language
  at the top of the Settings drawer and nothing is applied until it's valid.
- Changing the COM port / refresh rate / vendor ID reconnects automatically;
  changing the bar count or channel map re-sends the frame immediately. No
  restart needed for any setting.
- Delete `settings.json` (or use System > Factory reset) to go back to
  `config.js`'s defaults.

## Effects

Seven blue software effects, all started/stopped from the "Effects" section
(or `POST /api/effect/start { "name": "..." }` / `POST /api/effect/stop`):

| Name | Key | What it does |
|------|-----|--------------|
| Blue Wave | `blueWave` | Highlight sweeps back and forth across the bars |
| Blue Breathe | `blueBreathe` | All bars fade in and out together |
| Ocean Ripple | `oceanRipple` | Sine waves roll continuously down the line |
| Comet Chase | `cometChase` | Bright comet with a fading tail runs bar 1 -> last |
| Ice Sparkle | `iceSparkle` | Random bars twinkle icy white over deep blue |
| Blue Burst | `blueBurst` | Pulses burst from the center out to both ends |
| Aurora | `aurora` | Slow gradient flowing through three blues |

- They run as a ~20fps software animation (`dmxController.js`'s
  `EFFECT_FRAME_MS`) computed by `effects.js`, independent of the DMX wire
  refresh rate - the wire just carries whatever the latest computed frame
  is.
- Picking any master/preset/per-bar color, or hitting Blackout, cancels the
  effect automatically (manual color control always wins). The Brightness
  slider does *not* cancel it - it dims the effect in place.
- The Auto Schedule's "Play at opening" picker chooses which effect starts
  when the cafe opens (Blue Wave by default).
- `effects.js` is shared: Node `require()`s it and the browser loads the same
  file from `/shared/effects.js` for the dashboard previews, so they can't
  drift apart.
- To add an effect: add an entry to `CATALOG` in `effects.js` (label,
  description, `params` metadata and a `render(elapsedSeconds,
  fixtureCount, options)` function) and a defaults object under `effects`
  in `config.js`. The dashboard tile, Settings form, validation and schedule
  picker all come from that automatically.

## Frontend / styling

- No framework, no bundler: `public/index.html` + ES modules in `public/js/`.
- Styling is Tailwind CSS v4. The source is `src/styles.css` (brand colors
  are built around the logo's `#48B9FF`; headings use Rajdhani to match the
  logo lettering). After changing classes or styles, rebuild with
  `npm run build:css` (or `npm run watch:css` while developing). The built
  `public/css/app.css` is committed, so the cafe PC never needs a build step.
- Icons (Lucide) and fonts are served locally from `node_modules`, so the
  dashboard works without internet. `start.bat` runs `npm install` on every
  launch so packages added by an update get installed.

## API

- `GET  /api/status` - `{ connected, port, brightness, fixtures }`
- `POST /api/color/all        { r, g, b }` - set every bar
- `POST /api/color/fixture/:id { r, g, b }` - set one bar (id = 1-20)
- `POST /api/brightness        { value }` - dim multiplier, 0-1
- `POST /api/blackout` - zero every channel immediately
- `POST /api/reconnect` - re-scan for the FTDI USB-DMX cable and reopen the
  connection (also available as a "Reconnect" button in the UI, shown
  whenever the status indicator goes red)
- `POST /api/effect/start { name }` - start an animated effect (see the
  Effects table above); cancelled automatically by any manual color change
- `POST /api/effect/stop` - stop the running effect and hold the last
  static color
- `GET  /api/config` - `{ config, defaults }` (live settings + factory defaults)
- `PUT  /api/config { config }` - validate, save to `settings.json` and apply;
  400 with `{ errors: [...] }` if anything is invalid
- `POST /api/config/reset` - delete `settings.json`, back to `config.js`
- `GET  /api/ports` - list serial ports (for the COM port picker)
- `GET  /api/schedule` / `POST /api/schedule { enabled?, hours?, openEffect? }`
- `GET  /api/update/status` - `{ branch, localCommit, remoteCommit, behind, ahead, updateAvailable, checkedAt, error }`
- `POST /api/update/check` - force an immediate `git fetch` + recompute
- `POST /api/update/pull` - fast-forward `git pull`; refuses if there are
  uncommitted local changes or if it can't fast-forward

## Checking for updates

The dashboard shows the running branch + short commit hash in the header
(e.g. `main @ b98b513`), and a banner appears when the deployed checkout
is behind `origin` with a **Pull Update** button.

- Requires this directory to be a git repo with a configured upstream
  (already true here - `origin` -> `github.com/KayTwenty/ggLight`).
- Checked automatically once at startup and every 30 minutes after
  (`gitUpdater.js`); the dashboard itself polls the cached result every 5
  minutes, so it never triggers a network call on its own.
- Pulling is fast-forward-only and refuses if there are uncommitted local
  changes - commit or stash first. (Settings saved from the app live in the
  gitignored `settings.json`, so they don't count.)
- **Pulling does NOT restart the server.** Node doesn't hot-reload changed
  files on a running process, so new code only takes effect once you close
  the server window and re-run `start.bat`. The UI reminds you of this
  after a successful pull.

## Notes on the hardware/driver

- Open DMX USB is a "dumb" interface with no onboard timing generator.
  The `dmx` package's `enttec-open-usb-dmx` driver runs its own internal
  refresh loop (a `setInterval`, independent of whether you actually
  change any colors) that continuously resends the full frame with a
  proper DMX break/MAB signal. `config.js`'s `dmx.refreshRateHz` (currently
  tuned to 21fps for this hardware - the low end of the ~21-44fps valid
  range) is passed straight into that driver. Don't remove or bypass this
  - without it the bars will flicker or go dark.
- Each bar's non-RGB channels (dimmer/strobe/mode/speed/background) are
  re-sent as fixed "static color mode" values on every single frame (see
  `config.js`'s `staticChannelValues` and `dmxController.js`'s
  `pushFrame()`). This is what keeps the bars from sitting dark (dimmer
  channel needs a nonzero value) or drifting into a built-in auto-pattern.
- The connection status shown in the UI comes from listening directly on
  the open serial port for `close`/`error` events, not from polling. An
  earlier version polled `SerialPort.list()` on a timer instead, which
  turned out to intermittently starve the driver's continuous write loop
  (both share libuv's threadpool) long enough for the bars' signal-loss
  watchdog to trip - visible as a periodic flicker back to the same
  color. If you ever see that flicker pattern again, suspect anything else
  in the process that repeatedly touches the serial subsystem on a timer.
  If the cable is unplugged and replugged, click the **Reconnect** button
  that appears next to the status indicator (or `POST /api/reconnect`) -
  no server restart needed.
- The last color set on every bar, and the brightness level, are saved to
  `state.json` (in the project root, gitignored) a moment after each
  change. On startup, the server loads that file and re-applies it before
  the DMX refresh loop starts, so a server restart/crash/power blip
  doesn't blackout the room - it comes back showing whatever was live
  before. Delete `state.json` if you ever want a clean all-off start.
