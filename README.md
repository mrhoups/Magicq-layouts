# MagicQ Layouts

A companion app for **ChamSys MagicQ**. Build plot views (layouts) from your console patch and label every fixture with its **fixture ID** or **DMX address**. Then tap fixtures on the plot to **select them on MagicQ**, from a laptop or a tablet at FOH.

It runs as a small local server that relays commands to MagicQ over UDP, with a browser UI. It has no dependencies and needs no build step: just Node.js.

![Operate mode: fixtures selected on MagicQ, in order](docs/operate.png)

## Features

**Layouts from the patch**
- Import the patch CSV that MagicQ exports. WYSIWYG, Vectorworks, Capture and Depence CSVs are also detected. Column headings follow MagicQ's own alias list, and a mapping dialog covers anything unusual.
- If the CSV carries **X/Y/Z positions**, one click builds a top-down plan from them.
- Keep several layouts per show (stage plot, FOH truss, floor, LED wall…). The same head can sit on any number of layouts.
- Drag heads from the patch list, or use **Place all unplaced** to get one row per fixture type.
- Arrange tools: align, distribute, row, column, grid, arc, circle, mirror, rotate, and reverse head order.
- Draw trusses and pipes, stage areas, and text. You can also put a venue plot image underneath.
- Symbols are inferred from the fixture type (spot, wash, beam, profile, PAR/dimmer, bar, strobe, blinder, panel, effect) and can be overridden per fixture.
- Colour fixtures by type or by DMX universe. A legend shows counts per type.

**Labels: ID, DMX or both** (press `L` to cycle)
- `ID` shows the head number (fixture ID), `DMX` shows the address, and `ID+DMX` shows both. `Name` and `Type` modes are also available.
- DMX can be shown as `1-001`, `1.001`, `1/1` or absolute (`513`).

**Operate: select fixtures on MagicQ**
- **Layout pages:** a rail of large, colour-coded touch buttons switches between layouts in one tap. Long-press (or right-click) a page to rename it, change its colour, move it or delete it, and tap ＋ Page to add one. Each button shows how many of its fixtures are selected on MagicQ. PageUp/PageDown also step through pages, and on phones and portrait tablets the rail becomes a strip above the plot.
- Tap a fixture to select or deselect it on MagicQ.
- Drag a box to add fixtures. **Selection order follows the drag direction**, so a right-to-left drag gives a reversed order for fans and FX spread. Alt-drag removes fixtures.
- Tap a truss to select every head hanging on it, in order along the truss.
- Odd / Even / Invert / Reverse / All on layout, and select by fixture type from the legend.
- Programmer controls: Full / 50% / Out / intensity slider / Locate / Next / Prev / Clear, plus MagicQ group select.
- **Saved selections** recall a selection in one tap, in the same order.
- Untick *Send to MagicQ* to rehearse without the console. Commands are logged but not sent.

**Round trip back into MagicQ**
- **Output grid** (`gridN.csv`): MagicQ's Outputs → Plan View loads it as a head-number grid. If MagicQ runs on the same computer, the app can write the file into the show folder and tell MagicQ to load it.
- **MagicVis XYZ** CSV, for Patch → Import Heads → *Vis only*.
- Paperwork: Print / PDF, SVG, PNG with a title block and legend, and a patch list CSV.

**Checks**: overlapping DMX footprints, footprints past channel 512, duplicate head numbers, unpatched heads, and heads on a layout that have left the patch.

**Re-sync**: re-import a newer patch at any time. A diff shows added, changed and removed heads, and layout positions are kept. You can also point the app at a patch CSV file and it will offer a re-sync whenever MagicQ re-exports it.

## Quick start

```bash
git clone https://github.com/mrhoups/magicq-layouts.git
cd magicq-layouts
npm start
```

Open http://localhost:8077. The terminal also prints a network address you can open on an iPad or tablet on the same network. Click **Load demo rig** to try it without a console.

Requires Node.js 18 or newer. No `npm install` is needed.

| Environment variable | Default | Purpose |
|---|---|---|
| `PORT` | `8077` | Web UI port |
| `HOST` | `0.0.0.0` | Use `127.0.0.1` to keep it to this computer only |
| `MQL_DATA` | `./data` | Where shows and settings are stored (JSON files) |

## Desktop app (Windows 11, macOS, Linux)

The same app is also packaged as a standalone desktop app with Electron. It runs the server inside the app and stores shows in your user data folder.

```bash
npm install          # once: installs Electron and electron-builder (dev only)
npm run desktop      # run the desktop app from source
npm run dist:mac     # build .dmg/.zip (Apple Silicon + Intel)
npm run dist:win     # build the installer (x64 + ARM64) and a portable .exe
npm run dist:linux   # build .AppImage and .deb
```

Builds land in `dist/`. Notes:
- **Tablets:** the desktop app keeps tablet access off by default. Turn it on from **Network → Share on Network** or in Settings. The command-line server (`npm start`) shares by default, as before.
- **Unsigned builds:** macOS asks you to right-click → Open on first launch, and Windows SmartScreen shows "More info → Run anyway". Code signing needs an Apple Developer ID and a Windows signing certificate.

## Setting up MagicQ

### 1. Export the patch

- **MagicQ 1.9.x and newer:** Patch → **View Heads** → toolbar **File and Print Window** → choose the fields → **Create CSV**. Include *Head No, Name, Type, Mode, DMX* and, if you have them, *Chans* and *X/Y/Z Pos*.
- **Older versions:** Patch → **View Chans** → **EXPORT HEADS**. This gives the fixed columns `Headno, Headname, Dmxno, Headtype, Gel, Pinv, Tinv, Swap`.

Then in MagicQ Layouts: **Import CSV**.

### 2. Allow remote selection

Choose one transport in MagicQ Layouts ⚙ Settings, and set MagicQ to match:

| MagicQ Layouts protocol | MagicQ setting (Setup → View Settings → Network) | Port |
|---|---|---|
| ChamSys Remote Ethernet (CREP header) | Ethernet Remote Protocol = **ChamSys Rem rx** (or tx + rx) | 6553 |
| ChamSys Remote Ethernet (no header) | Ethernet Remote Protocol = **ChamSys Rem (rx no header)** | 6553 |
| OSC (`/rpc`) | OSC mode = **Rx** (or Tx and Rx), and set the OSC receive port | 8000 typical |

Enter the console's IP address (or a broadcast address), tick **Enabled**, and press **Test**. The test sends *Deselect all* (`3H`).

> **MagicQ PC / Mac:** the remote protocol and OSC only work when MagicQ is **unlocked by a MagicQ Wing or Interface** (MagicDMX does not count). Consoles work as they are, but OSC is not available on the MQ40/MQ40N. Remote control is not supported in net session mode.

### 3. (Optional) MagicQ on the same computer

Under Settings → *MagicQ show folder*, give the path to the show folder. **Export → Write + load in MagicQ** then writes `gridN.csv` there and sends the Load Grid command. Under *Watch patch CSV*, give the path of your exported patch file to get automatic re-sync prompts.

## How selection works

The app uses the documented **ChamSys Remote Protocol** programming commands:

| Action | Command sent |
|---|---|
| Select heads 5–10 | `1,5,10H` |
| Select head 12 | `1,12H` |
| Deselect heads | `2,<start>,<end>H` |
| Deselect all | `3H` |
| Select MagicQ group 7 | `4,7H` |
| Intensity 50% | `5,50H` |
| Clear programmer | `9H` |
| Locate | `40H` |
| Next / previous head, all heads | `30H` / `31H` / `32H` |

Selections keep their order. Consecutive ascending heads are merged into a range, so `1,2,3,7,6` becomes `1,1,3H 1,7H 1,6H`. A single action goes out as a single UDP packet. See [docs/PROTOCOL.md](docs/PROTOCOL.md) for the packet format.

For safety the server **refuses** the remote commands that save or load shows, import patches, shut down, or trigger hot takeover (`90, 91, 92, 94, 112, 911, 999`). Load Grid (`93`) is only sent by the grid export action.

**Limitations**
- Selection is one-way. MagicQ does not report its selection over these protocols, so selecting on the console is not reflected here. **Clear sel.** or **Resend selection** brings them back in step.
- Heads are selected as whole heads. Multi-element sub-selection is not supported through the remote protocol.
- The CREP header byte order is little-endian. The manual specifies this for the magic (`PERC` on the wire). If your MagicQ ignores CREP packets, switch to *no header* or OSC.

## Keyboard shortcuts

| Key | Action |
|---|---|
| `E` / `O` | Edit / Operate mode |
| PageUp / PageDown | Previous / next layout page |
| `L` | Cycle labels (ID → DMX → ID+DMX → Name → Type) |
| `F`, `+`, `-` | Fit, zoom in, zoom out (also pinch, ⌘/Ctrl-scroll) |
| `V` `T` `R` `X` | Select, Truss, Area, Text tool |
| Arrows | Nudge by grid step (Shift ×4, Alt fine) |
| `[` `]` | Rotate −15° / +15° |
| Delete | Remove from layout |
| ⌘/Ctrl Z, ⇧⌘Z | Undo / redo |
| ⌘/Ctrl A | Select all (in Operate: select all on MagicQ) |
| Space-drag, right-drag, two-finger drag | Pan |
| Alt while dragging | Disable snap |

## Coordinates

Layouts are in metres. The top of the page is **upstage**, and **CL** marks the centre line. MagicQ uses X across, Y up and Z for depth. Plans built from XYZ map X → X and Z → up/down the page, and the Vis export reverses that, using the layout's *Trim* height for Y. If a plan comes out upside down, use the *Flip front/back* options.

## Project layout

```
server/    Node HTTP server, JSON storage, UDP bridge to MagicQ (CREP / OSC)
shared/    Code used by both server and browser: CSV, patch import, commands, exporters
public/    The web app (vanilla ES modules + SVG)
test/      node:test unit tests  →  npm test
samples/   Example patch CSVs
```

## Roadmap ideas

- Read the patch straight from a MagicQ `.shw` file
- Live intensity and colour feedback on the plot (via Art-Net/sACN input)
- Multi-element (pixel) selection
- Per-layout label overrides and gel colour swatches
- Shared multi-user sessions (two tablets in sync)

## Disclaimer

This is an independent, community-made tool. It is not affiliated with or endorsed by ChamSys Ltd. MagicQ and ChamSys are trademarks of their respective owners.

## License

MIT
