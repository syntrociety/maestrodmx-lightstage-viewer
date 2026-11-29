# User guide

Lightstage Viewer is a companion for the [MaestroDMX](https://maestrodmx.com) lighting controller. It shows your rig on a full-screen stage, follows the show and cue Maestro is playing, lets you edit cues with Maestro's own Preview, and places every fixture from your Maestro Stage in 2D and 3D.

![Lightstage Viewer in 3D with zones, fixture inspector and dock](screenshots/hud-3d.png)

- [Start](#start)
- [The screen](#the-screen)
- [Views](#views)
- [Fixtures from the Maestro Stage](#fixtures-from-the-maestro-stage)
- [Build a fixture profile from a manual](#build-a-fixture-profile-from-a-manual)
- [Show and cues](#show-and-cues)
- [Simulation and Art-Net in](#simulation-and-art-net-in)
- [Music, Lexicon and haze](#music-lexicon-and-haze)
- [Keyboard and mouse](#keyboard-and-mouse)
- [Troubleshooting](#troubleshooting)

## Start

You need Python 3.9 or newer. There is nothing to install.

```sh
python3 viewer.py --maestro http://maestro.local:8888/mcp --open
```

| Option | What it does |
| --- | --- |
| `--maestro URL` | Maestro's MCP address. Without it the viewer runs on the local layout only. |
| `--rig FILE` | Layout file with positions (and, without Maestro, the patch). Defaults to `web/example.json`. |
| `--port N` | Web port, default 8317. The page is only reachable from this computer. |
| `--backup-dir DIR` | Where the Download Show copy goes before the first Save Cue. Default `~/.config/lightstage-viewer/show-backups`. |
| `--lexicon-port N` | Lexicon Local API port, default 48624. |
| `--open` | Opens the browser. |

Enable MCP on Maestro first. No Maestro at hand? Run the demo controller from [Try it without a Maestro](#try-it-without-a-maestro).

## The screen

- **Top bar:** the layout name and Stage, the views (Front, Floor plan, 3D, Show), the **Maestro** lamp (green when connected, red when Maestro stops answering), the signal menu (Simulation or Art-Net in), Profiles for reviewing fixture manuals, a coffee cup to support the project via PayPal, Edit layout, Open layout file, Hide panels and Fullscreen.
- **Zones · now playing** (left): each Maestro zone with the Pattern, Brightness and Colour Palette of the cue that is playing. Click a zone to select its first fixture.
- **Fixture** (right): an illustration of the model whose lenses light up in the current colour, Brightness, Pan and Tilt in degrees, the patch and every DMX channel with Maestro's own names.
- **Dock** (bottom): the playing show and cue with Previous cue, Play/Pause and Next cue; Choose show and Load Show; the Lexicon link; music to Maestro's audio input; and the preview haze.

Click a panel title to fold it away. The viewer remembers this per panel.

## Views

| View | Shows |
| --- | --- |
| **Front** | The stage as the audience sees it: heights at full scale, the dance floor as a shallow strip. |
| **Floor plan** | Straight down. Drag fixtures here in Edit layout. |
| **3D** | A walkable perspective from the dance floor or the DJ booth. Drag to look around, use the arrow keys to walk, set the eye height. **Dark room** (on by default) turns the room down to near black, as in a club at night, so the beams and the light they throw are what you see; the floor then reads as glossy and mirrors the lenses and the first metre of each beam. **Walls** (on by default) adds a back wall behind the booth, two side walls and a front wall at the far end of the room, sized from the stage, that show only the light that lands on them. A layout file can set its own with `"room": { "walls": ["back", "left", "right", "front"], "back": -3, "left": -6, "right": 6, "front": 12, "height": 5 }` (metres; any part may be left out). **Cinematic** (off by default) moves the camera on its own: eased moves of 6–12 s between the dance floor and booth views and wide, high, low and side shots, with a hold on each, and a cut to the next shot when Maestro changes cue. Dragging, walking, Reset camera or another viewpoint hands the camera back to you. |
| **Show** | The cue editor (see below). |

![Front view](screenshots/front-view.png)

## Fixtures from the Maestro Stage

Maestro manages the fixture patch and groups. Lightstage reads the active Stage, including repeated fixtures, and stores the visual layout with positions, heights and beam settings per Stage.

### Add a fixture

1. In Maestro, open the Stage you want to visualize and go to **Patcher → Add Fixture → Load from Profile**. If the profile is missing, [prepare one from the manufacturer’s manual](#build-a-fixture-profile-from-a-manual) and import it into Maestro’s library first.
2. In Patcher, choose the DMX mode that matches the physical fixture, assign its output, starting address and fixture group, then save. Keep this Stage active in Maestro. [MaestroDMX Patcher guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000070488)
3. In Lightstage, open **Edit layout → Fixtures from Maestro → To place**. Newly patched fixtures appear automatically while the viewer tab is visible. Use the refresh button next to the list to check immediately. **Add scenery** is for stage objects such as stands and the booth.

### Place fixtures

![Floor plan with the Fixtures from Maestro list](screenshots/floor-plan-layout.png)

1. A number on the **Edit layout** button shows how many fixtures still need a place.
2. In **Fixtures from Maestro**, use **To place** for new or unplaced fixtures and **All** to find a fixture you have already placed. The list shows the zone and DMX address.
3. **Drag** a fixture from the list onto the floor plan and drop it where it hangs, or click it to put it in front of the booth and drag it from there. You can also type X, Y and height in metres. Positive Y points towards the audience. Releasing outside the plan puts it back in the list.
4. Fixtures dropped near others **snap into line**: the same row or column, the row's height for fixtures of the same kind, and the spacing the row already uses. A dashed guide shows the alignment. Hold ⌥ Option (Alt) to place freely.
5. Adjust DMX modes, addresses and groups in Maestro. Lightstage updates the patch and keeps the positions of existing fixtures.

### Aiming fixtures

Fixed fixtures such as PARs shine along their **Heading**: 0° faces the audience, positive turns towards stage right as seen from the booth (+X). To aim them the way they hang:

- **Right-click → Aim at dance floor** turns one fixture towards the middle of the dance floor; **Aim *group* at dance floor** does this for its whole fixture group, each fixture from its own spot.
- **Shift-drag** a fixture on the floor plan (in Edit layout) to point it at the pointer. **Shift+⌥ Option (Alt)-drag** turns its whole group with it, mirrored on the other side of the dance floor.
- Under **Edit fixture group**, **Turn inwards (°)** turns every member towards the middle (negative: outwards), mirrored left and right, so a symmetric rig stays symmetric. Type the exact value per fixture under **Heading (°)**.

#### Aim at a target

In **Edit layout**, the **Aim** section of a selected PAR, uplight, moving head or laser sets where it points and keeps it there:

- **This fixture** or **Whole group** (its Maestro fixture group, such as the Compar PARs in Wash). For a group, **Parallel** gives every fixture the same direction, measured from the middle of the group; **To one point** aims every fixture at the target itself.
- **Aim at** picks a target: the middle of the dance floor, the DJ booth, the back wall, audience left or right, over the audience, or **Own point**.
- **Aim by clicking**, then click on the floor or a wall in Floor plan or 3D where the light should land. A dashed line from each lens shows the result before you click. Floor plan sets the point on the floor; 3D also reaches the walls. Esc cancels.
- **Mirror to other side** copies the aim to the fixture across the room's centre line: the one at the mirrored position, or else the one whose name swaps Left/Right (Links/Rechts). Audience left becomes audience right and headings are mirrored. With **Whole group**, the group's fixtures on the selected fixture's side are copied to their partners.
- **Undo aim** puts back the last aim change.

The layout stores the target, not only the angles, so a light keeps pointing at it when its stand, totem or the dance floor moves. What it sets depends on the fixture: a PAR or uplight gets a fixed direction; a moving head gets its home direction, and DMX pan and tilt move it from there; a laser gets the aim of its fan. Typing a heading or tilt, turning a fixture with Shift-drag or **Aim at dance floor** replaces the target with that direction. Targets come from the room and stage bounds (left is −X, as on the floor plan); move them in the layout file with `"targets": { "danceFloor": [0, 4, 0] }` and the same names (`booth`, `backWall`, `audienceLeft`, `audienceRight`, `overAudience`), in metres.

A layout saved in the browser wins over the layout file the viewer was started with (`--rig`). To move one fixture from the file anyway, give its position a higher `"revision"` (1, then 2, ...): on the next load the browser takes that fixture's position from the file once and keeps everything else. The viewer reads the file when it starts, so restart it after editing the file.

### Moving heads, stands and truss

- A moving head's position is where it is **mounted**: the underside of its base. Under Edit layout → **Mounting** choose **Upright** (standing on a truss top plate or the floor; the head sits above that point) or **Vertical** (the bracket on the base bolted to the front of a truss; the head sticks out of the truss face and pans around the axis that points to the audience). Heading and downward tilt mean the same for both, and the simulation aims both at the dance floor. Layouts made before this treated the position as the head itself, so their heads now stand about 25 cm higher; lower them under Edit layout if needed.
- Fixtures on a stand hang on its T-bar. A fixture that ends up beside or behind the bar is put back on it automatically, and a PAR released close to a T-bar, at about its height, is hung on it. Drag a fixture well away from its stand (more than about half a metre) to take it off.
- With **Show stands and truss** on, stands are drawn as black tripod lighting stands with a T-bar, truss towers with Ø 50 mm chords, a 45 × 45 cm floor plate and a top plate, and a free-standing laser on its own tripod. Set a truss tower's real width under Edit layout (new towers start at 29 cm).
- The DJ booth shows two media players and a mixer (the footprint of two Denon DJ SC6000s and an Allen & Heath Xone:96) and two monitor speakers on desk stands, turned towards the DJ.

**Right-click** a fixture on the stage for **Show details**, **Aim at dance floor** or **Remove from stage**. A removed fixture returns to the list; placing it again puts it back on the same spot.

![Context menu on a fixture](screenshots/context-menu.png)

Fixture positions and scenery are saved separately for each Maestro Stage in this browser. In **Art-Net in**, the viewer lights only the fixtures on the selected universe. USB fixtures remain available in Simulation. If multiple Stage outputs claim the selected universe, change the patch so it has a unique Art-Net output.

### Build a fixture profile from a manual

1. Open **Profiles** from the stage. Choose a catalog draft or select **Read PDF manual** and open the manufacturer’s text PDF. Extraction uses local Poppler and reads up to the first 120 pages of files up to 12 MB. Scans without selectable text need OCR first. Tables the parser cannot read completely are skipped.
2. Select each DMX mode. Confirm channel order, addresses within the mode, role and proposed defaults against the cited chart. Expand **Manual values** to see the original value ranges. Maestro types and defaults are editable.
3. **Compare Maestro JSON** loads a previous export side by side. Compare identical mode sizes carefully where the fixture has more than one personality with the same channel count. Include only the modes that belong to your hardware revision.
4. Mark every included mode reviewed to enable **Download Maestro JSON**. In Maestro choose **Fixture Profiles → Add Profile → Upload Profile File**. The import adds a profile to the library. Follow [Add a fixture](#add-a-fixture) to patch an instance of that profile on the active Stage.

The catalog includes Ayra Compar 50, Showtec Shark Beam FX One, LightmaXX Nano Spot ARC, BeamZ BBP94 and MHL74, Laserworld CS-1000RGB MK3 and JEM ZR25. The laser export keeps its defaults off. A decoder needs an exact manufacturer and model before a profile can be reviewed.

## Show and cues

![Cue editor with the palette picker open](screenshots/show-cue-editor.png)

### Browse cues in fullscreen or with hidden panels

With **Fullscreen** or **Hide panels** on, move the mouse or touch the screen to bring up a small bar at the bottom: the show, *Cue n / N · name*, and big **‹** and **›** buttons. It fades after about 3 seconds without input, so the picture stays clean. The keys work while it is hidden too:

- **←** / **→**, or **Page Up** / **Page Down** (what most presentation clickers send): previous / next cue.
- **Home** / **End**: first / last cue of the show.

These do exactly what the dock's **Previous cue** and **Next cue** do: the step goes to Maestro, which plays that cue. They never go past the first or last cue and never change the show (Home and End start that cue in the show that is loaded). In this mode ← → step cues instead of walking in 3D; ↑ ↓ still walk forward and back. Escape brings the panels back.

Choose **Show** in the top bar. Pick a show and a cue. Per zone you can change:

- **Pattern** and **Colour Palette** (with search, colours and your own and built-in palettes);
- the sliders the pattern offers: Brightness, Excitement, Background, Mover Range, Mover Speed, and for Core patterns their own controls;
- **Audio Reactivity**, **Blackout On Silence** and the **Allow** triggers.

Duration Type, Transition and In/Out Duration apply to the whole cue. FX Palettes are shown but edited on Maestro.

- **Preview** plays the edited cue on the lights through Maestro's cue preview without changing the show. Changes update the preview as you go. **Stop Preview** returns to the show. The show must be loaded on Maestro.
- **Save Cue** writes only the fields you changed in this cue; edits made on Maestro meanwhile are kept. **Save as New** adds a copy after the current cue.
- Before the first save of a show in a session the viewer saves a **Download Show** copy (`export_show`). If that backup fails, nothing is saved.
- **Play Cue** starts the loaded show from this cue.
- Leaving a cue, a show or the workspace with unsaved changes asks first.

Strobe and blinder limits stay with Maestro.

## Simulation and Art-Net in

Open the signal menu in the top bar.

- **Simulation** plays a cue without Art-Net: the one Maestro plays, any cue you choose, or the cue you are editing. Patterns, palettes and sliders come from Maestro; the movement is approximated with a steady 124 BPM pulse. Moving heads always aim at the dance floor in front of the booth, within Mover Range and at Mover Speed.
- The simulation keeps what Maestro holds fixed on the Stage (for example a fixed Dimmer or Shutter, a lens or prism channel at 0) and keeps moving heads inside the share of pan and tilt Maestro may use. FX snapshots from FX Palettes are not simulated.
  Maestro palettes keep White, Amber and UV values separate when the fixture has those channels. **Use white emitter for RGB neutrals** approximates RGB-to-RGBW in the viewer. Calibrated amber and lime upmixing depends on the fixture. UV is shown as a channel value when supplied by the palette.
- **Art-Net in** shows the DMX values Maestro really sends. Add this computer as an Art-Net node on a copy of your Stage, patch the fixtures to that output at the same addresses, then choose the sender and universe. See the [MaestroDMX Art-Net guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000252041-art-net-and-maestrodmx).

### How light is drawn

Each light is drawn by its colour and its output separately, on a perceptual scale, so a PAR at 10% reads as a faint coloured light rather than a dark one. Fixture models differ in strength (a Shark Beam outshines a compact PAR), a narrow beam makes a smaller, brighter pool and a brighter shaft in haze, and overlapping pools add up. Lit lenses glow, and bright light blooms softly into its surroundings. The haze drifts: a slow smoke texture thins the scattered light in patches, more so with more **Preview haze**. A laser is drawn as a fan of thin beams in its colour that end in sharp dots where they land on a wall or the floor, or fade out in the haze. By default a laser shines over the audience: its fan passes about 2.6 m above the middle of the dance floor and keeps rising (at most 15° up). A laser you place from the fixture list stands 2.2 m high (its lens, as **Height (m)** shows), as on a tripod. Set its own **Downward tilt** (negative aims upwards) and **Heading** under **Edit layout → Beam and movement range**; both are stored in the layout. In the simulation it follows its zone (brightness, colour and movement); on Art-Net in it is read from common laser channels (on when Mode is above 0, colour from a Colour channel; Offset X/Y 0–127 set the position, with 64 in the middle, and 128–255 sweep automatically; Rotation Z 128–255 turns the fan, while 0–127 only turns the pattern and leaves the fan flat; Size X widens it unless Maestro drives Size X as the laser's dimmer; names such as Modes, Color or Rotation Z-Axis count too). The fan always spreads to both sides of where the laser points, and the zone's movement swings it left and right of centre, which is a likeness rather than its exact pattern. A fixture with a colour wheel (a `COLOR_WHEEL` channel on the Maestro Stage, such as the Laserworld CS-1000RGB MK3) is drawn only in the colours its wheel has, never in a mixed palette shade. In the simulation the palette colour snaps to the nearest wheel colour: the closest by RGB, with white folded in and both at full brightness, skipping "Original colour" and automatic effects. That is a best guess at how Maestro picks a wheel colour, so a warm gold may show as yellow or red. On Art-Net in the wheel channel's value is read after the fixture's manual where the viewer knows it (for the CS-1000: 0–24 original colour, 25–49 purple, 50–74 red, 75–99 yellow, 100–124 green, 125–149 cyan, 150–174 blue, 175–199 white, 200–224 automatic effect), else from the Stage's wheel. Original colour and automatic effects are no single colour and show as a slow cycle through the wheel's colours. The inspector names the wheel colour next to the channel. A fixture with a **Prism** channel splits its beam into thinner copies around the axis (0–7 out, then 3, 4, 5, 6 or 8 facets), turned by a **Prism rotation** channel. A **Gobo** channel lays a pattern into the pools on floor and walls (0–7 open, then dots, star, ring and breakup in turn, every 16 values) and breaks the beam up into shafts in the haze, turned by **Gobo rotation**. For both rotation channels, 0–127 sets an angle, 128–191 turns clockwise and 192–255 counterclockwise, slow to fast. Without the fixture's manual these ranges are a general guess; the Shark Beam FX One keeps its own three-lens Beam effect. A shutter or strobe channel on any fixture flashes the light, so Maestro's strobe cues show; without the fixture's manual the viewer assumes 0–9 (and the value Maestro holds when the shutter is open) is open and higher values strobe faster. **Preview haze** sets how much of the beams you see in the air.

### Showtec Shark Beam FX One

The Shark's channels follow the DMX table in its manual (8- and 16-channel modes use the same values). The inspector names what each value does, for example *Zoom · 32°* or *Beam · ↻ 40%*.

| Channel | Values |
| --- | --- |
| Zoom | 0–255: from small to big, drawn as a 4–60° beam |
| Beam (the three front lenses) | 0: closed, one beam · 1–100: the three beams open up to 90° · 101–133: bouncing between closed and open, slow to fast · 134–194: counterclockwise rotation, fast to slow · 195–255: clockwise rotation, slow to fast |
| Strobe/Shutter | 0–9 and 251–255: open · 10–250: strobe from low to high frequency (up to 20 Hz) |
| Color Macros | Only with Strobe/Shutter at 251–255. 0–10: off · 11–150: fixed colours (Red, Green, Blue, White and their mixes) · 151–200: colour switch · 201–255: colour flow |

The manual gives no spread while the lenses rotate, so the viewer draws the turning beams 30° open. On Maestro these channels are usually fixed on the Stage or set by FX snapshots; in Simulation the Stage values apply (a Beam of 0 is one closed beam), and **Art-Net in** shows what the FX Palettes send.

## Music, Lexicon and haze

- **Music → Maestro Audio** plays a local file through this computer's output. Patch that output to Maestro's Line In for audio-reactive cues.
- The **link** button next to Load Show assigns the chosen show to a Lexicon track: connect Lexicon, search or use the selected track, then **Assign show to track**. The viewer writes a `[licht:…]` marker in the track comment and a tag in the MaestroDMX category.
- **Preview haze** only changes how visible the beams are in the viewer. It does not control a fog machine (Maestro calls that Fog).

## Keyboard and mouse

| Action | How |
| --- | --- |
| Context menu on the selected fixture | Right-click, or ⇧F10 / the context-menu key with the stage focused |
| Walk in 3D | Arrow keys with the stage focused (in fullscreen or with hidden panels, ← → step cues; ↑ ↓ still walk) |
| Previous / next cue in fullscreen or with hidden panels | ← / →, or Page Up / Page Down (presentation clicker); Home / End for the first / last cue |
| Dropdown lists | Space, Enter or ↓ to open; arrows, Enter, Escape; type to jump |
| Palette picker | Type to search; ↑↓ by row, ←→ by card, Enter to choose |
| Close a menu or popover | Escape or click outside |
| Bring hidden panels back | Escape |
| Place without snapping | Hold ⌥ Option (Alt) while dragging |
| Turn a fixture / its group | Shift-drag / Shift+⌥-drag on the floor plan in Edit layout |
| Aim by clicking | Edit layout → Aim → Aim by clicking, then click on the floor or a wall; Escape cancels |

Animations follow the macOS setting *Reduce motion*.

## Try it without a Maestro

```sh
python3 tools/demo_maestro.py
python3 viewer.py --rig docs/demo/demo-layout.json --maestro http://127.0.0.1:8398/mcp --open
```

The demo controller serves a fictional club with three shows. Changes live in memory until you stop it. The address can set a starting state, for example `#view=3d&panel=show&look=cue:2&camera=booth`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Maestro lamp is red | Is MCP enabled on Maestro and is the address right? The panels keep the last known state. |
| A new fixture is missing from Lightstage | Check that you saved the fixture in **Patcher** on the active Maestro Stage. If you only imported a profile, add a fixture from it in Patcher. In Lightstage, open **Edit layout → Fixtures from Maestro → All** and use the refresh button. |
| A fixture is listed but absent from the drawing | Look for it under **To place** and drag it onto the floor plan. |
| “The Maestro Stage could not be loaded” | Lightstage shows the last Stage it saved in this browser, if available. It checks again automatically while the tab is visible. |
| Preview is greyed out | Load the show on Maestro first. |
| Nothing in Art-Net in | Is the computer added as an Art-Net node, is UDP 6454 free, and is the right sender/universe chosen? |
| A fixture shows “Disabled on Maestro” | Check in Maestro’s Patcher whether the fixture has an enabled output and is enabled. For live Art-Net, also check that the viewer is on the fixture’s universe. |
