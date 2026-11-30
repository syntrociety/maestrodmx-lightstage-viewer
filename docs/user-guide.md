# User guide

Lightstage Viewer is a companion for the [MaestroDMX](https://maestrodmx.com) lighting controller. It shows your rig on a full-screen stage, follows the show and cue Maestro is playing, lets you edit cues with Maestro's own Preview, and places every fixture from your Maestro Stage in 2D and 3D.

![Lightstage Viewer in Live: the 3D stage with the playing cue and the zone colours](screenshots/hud-3d.png)

- [Start](#start)
- [The screen](#the-screen)
- [Views](#views)
- [Fixtures from the Maestro Stage](#fixtures-from-the-maestro-stage)
- [Build a fixture profile from a manual](#build-a-fixture-profile-from-a-manual)
- [Show and cues](#show-and-cues)
- [Simulation and Art-Net in](#simulation-and-art-net-in)
- [Rehearse a track in 3D](#rehearse-a-track-in-3d)
- [Design a show for one recording](#design-a-show-for-one-recording)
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
| `--lexicon-playlist NAME` | The Lexicon playlist offered in Rehearse, default `Lightstage`. You can pick another one there. |
| `--open` | Opens the browser. |

Enable MCP on Maestro first. No Maestro at hand? Run the demo controller from [Try it without a Maestro](#try-it-without-a-maestro).

## The screen

The viewer has three modes, chosen in the middle of the top bar or with **L**, **P** and **S**. The stage stays on screen in all three.

- **Live** (the default): the stage fills the screen. A compact strip at the bottom left shows the show and cue Maestro is playing, the next cue and the zones. Each zone shows its Colour Palette as a colour bar, so the colour you see is the colour of the light. Click a light on the stage for its details (Brightness, Pan and Tilt, **DMX mode**, **DMX channels**). Close them with × or Esc. After four seconds without input the controls step back, and the cue stays readable. Cue steps only go to Maestro with the keyboard (← → and Page Up/Down), never with a stray click.
- **Program**: the cue list on the left, the stage in the middle, the cue editor on the right and the track rehearsal underneath, with the waveform, markers, **Design track…** and **Floor coverage**. Without a Maestro the stage takes the whole width above the rehearsal.
- **Setup**: a checklist from cable to layout. It has one step each for:
  - **Decks**: the players on the network, with their web console;
  - **Maestro**: choose and load a show, transport, and the Lexicon link;
  - **Signal**: Simulation or Art-Net in, Record & Replay and diagnostics;
  - **Place fixtures**: opens the layout editor on the right;
  - **Music to Maestro**;
  - **Files and support**: layout file, fixture profiles, captures, Buy me a coffee.

  A step that needs attention is orange, and the **Setup** button carries an orange dot.

Around the modes:

- **Signal chain** (top right): **Decks → Maestro → Art-Net**. Each link is green when it works and orange where the signal stops, with the reason on hover. Click a link to open its step in Setup. Without Maestro the chain is grey and the last link names the source, such as *Simulation*.
- **Show view** (the fullscreen icon, or **F**): fullscreen without controls. Esc or F leaves it.
- **Search everything** (the magnifier, or **⌘K** / **Ctrl+K**): every command by name, such as modes, camera, source, captures, layout file, fixture profiles and every fixture. ↑↓ chooses and Enter runs. Single-key shortcuts can be turned off here.
- **Camera** (bottom right): **Front**, **Plan** and **3D** (keys **1**, **2**, **3**), and the view chip with **Preview haze** and, in 3D, **Dark room**, **Walls**, **Cinematic**, **View from**, **Eye height** and **Reset camera**.

Click a panel title to fold the panel away, or a section heading to fold that section. The viewer remembers both in this browser.

## Views

| View | Shows |
| --- | --- |
| **Front** | The stage as the audience sees it: heights at full scale, the dance floor as a shallow strip. |
| **Floor plan** | Straight down. Drag fixtures here in Edit layout. |
| **3D** | A walkable perspective from the dance floor or the DJ booth. Drag to look around, use the arrow keys to walk. The **View** popover (the chip at the bottom left) sets the viewpoint, eye height and the switches below. **Dark room** (on by default) turns the room down to near black, as in a club at night, so the beams and the light they throw are what you see; the floor then reads as glossy and mirrors the lenses and the first metre of each beam. **Walls** (on by default) adds a back wall behind the booth, two side walls and a front wall at the far end of the room, sized from the stage, that show only the light that lands on them. A layout file can set its own with `"room": { "walls": ["back", "left", "right", "front"], "back": -3, "left": -6, "right": 6, "front": 12, "height": 5 }` (metres; any part may be left out). **Cinematic** (off by default) moves the camera on its own: eased moves of 6–12 s between the dance floor and booth views and wide, high, low and side shots, with a hold on each, and a cut to the next shot when Maestro changes cue. Dragging, walking, Reset camera or another viewpoint hands the camera back to you. |
| **Show** | The cue editor (see below). |

![Front view](screenshots/front-view.png)

## Fixtures from the Maestro Stage

Maestro manages the fixture patch and groups. Lightstage reads the active Stage, including repeated fixtures, and stores the visual layout with positions, heights and beam settings per Stage.

Lightstage uses the fixture profile to recognise models such as a CS-1000RGB MK3 patched under a nickname. In **Edit layout**, **Visual fixture type** lets you choose how an unfamiliar fixture is drawn. The choice is saved with that Stage.

### Add a fixture

1. In Maestro, open the Stage you want to visualize and go to **Patcher → Add Fixture → Load from Profile**. If the profile is missing, [prepare one from the manufacturer’s manual](#build-a-fixture-profile-from-a-manual) and import it into Maestro’s library first.
2. In Patcher, choose the DMX mode that matches the physical fixture, assign its output, starting address and fixture group, then save. Keep this Stage active in Maestro. [MaestroDMX Patcher guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000070488)
3. In Lightstage, open **Edit layout → Fixtures from Maestro → To place**. Newly patched fixtures appear automatically while the viewer tab is visible. Use the refresh button next to the list to check immediately. **Add to the stage → Add scenery** is for stage objects such as stands and the booth.

### Place fixtures

![Setup with the checklist, the floor plan and the Fixtures from Maestro list](screenshots/floor-plan-layout.png)

1. A number on the **Edit layout** button shows how many fixtures still need a place.
2. In **Fixtures from Maestro**, use **To place** for new or unplaced fixtures and **All** to find a fixture you have already placed. The list shows the zone and DMX address.
3. **Drag** a fixture from the list onto the floor plan and drop it where it hangs, or click it to put it in front of the booth and drag it from there. You can also type X, Y and height in metres. Positive Y points towards the audience. Releasing outside the plan puts it back in the list.
4. Fixtures dropped near others **snap into line**: the same row or column, the row's height for fixtures of the same kind, and the spacing the row already uses. A dashed guide shows the alignment. Hold ⌥ Option (Alt) to place freely.
5. Adjust DMX modes, addresses and groups in Maestro. Lightstage updates the patch and keeps the positions of existing fixtures.

### Aiming fixtures

Fixed fixtures such as PARs shine along their **Heading**: 0° faces the audience, positive turns towards stage right as seen from the booth (+X). To aim them the way they hang:

- **Right-click → Aim at dance floor** turns one fixture towards the middle of the dance floor; **Aim *group* at dance floor** does this for its whole fixture group, each fixture from its own spot.
- **Shift-drag** a fixture on the floor plan (in Edit layout) to point it at the pointer. **Shift+⌥ Option (Alt)-drag** turns its whole group with it, mirrored on the other side of the dance floor.
- Under **Fixture group tools**, **Turn inwards (°)** turns every member towards the middle (negative: outwards), mirrored left and right, so a symmetric rig stays symmetric. Type the exact value per fixture under **Heading (°)**.

#### Aim at a target

In **Edit layout**, the **Aim** section of a selected PAR, uplight, moving head or laser sets where it points and keeps it there:

- **This fixture** or **Whole group** (its Maestro fixture group, such as the Compar PARs in Wash). For a group, **Parallel** gives every fixture the same direction, measured from the middle of the group; **To one point** aims every fixture at the target itself.
- **Aim at** picks a target: the middle of the dance floor, the DJ booth, the back wall, audience left or right, over the audience, or **Own point**.
- **Aim by clicking**, then click on the floor or a wall in Floor plan or 3D where the light should land. A dashed line from each lens shows the result before you click. Floor plan sets the point on the floor; 3D also reaches the walls. Esc cancels.
- **Mirror to other side** copies the aim to the fixture across the room's centre line: the one at the mirrored position, or else the one whose name swaps Left/Right (Links/Rechts). Audience left becomes audience right and headings are mirrored. With **Whole group**, the group's fixtures on the selected fixture's side are copied to their partners.
- **Undo aim** puts back the last aim change, including after a patch refresh. Switching Stage or removing an affected fixture cancels the pending action.

The layout stores the target, not only the angles, so a light keeps pointing at it when its stand, totem or the dance floor moves. What it sets depends on the fixture: a PAR or uplight gets a fixed direction; a moving head gets its home direction, and DMX pan and tilt move it from there; a laser gets the aim of its fan. Typing a heading or tilt, turning a fixture with Shift-drag or **Aim at dance floor** replaces the target with that direction. Targets come from the room and stage bounds (left is −X, as on the floor plan); move them in the layout file with `"targets": { "danceFloor": [0, 4, 0] }` and the same names (`booth`, `backWall`, `audienceLeft`, `audienceRight`, `overAudience`), in metres.

To update a fixture position from a saved `--rig` file, increase its position's `"revision"` and restart the viewer. For a Maestro Stage, use a layout exported for that Stage and retain its `source` identity. An unbound rig can supply the initial placement. Each saved Maestro Stage then owns its positions.

### Moving heads, stands and truss

- A moving head's position is where it is **mounted**: the underside of its base. Under Edit layout → **Mounting** choose **Upright** (standing on a truss top plate or the floor; the head sits above that point) or **Vertical** (the bracket on the base bolted to the front of a truss; the head sticks out of the truss face and pans around the axis that points to the audience). Heading and downward tilt mean the same for both, and the simulation aims both at the dance floor. Layouts made before this treated the position as the head itself, so their heads now stand about 25 cm higher; lower them under Edit layout if needed.
- Fixtures on a stand hang on its T-bar. A fixture that ends up beside or behind the bar is put back on it automatically, and a PAR released close to a T-bar, at about its height, is hung on it. Drag a fixture well away from its stand (more than about half a metre) to take it off.
- With **Show stands and truss** on, stands are drawn as black tripod lighting stands with a T-bar, truss towers with Ø 50 mm chords, a 45 × 45 cm floor plate and a top plate, and a free-standing laser on its own tripod. Set a truss tower's real width under Edit layout (new towers start at 29 cm).
- The DJ booth shows two media players and a mixer (the footprint of two Denon DJ SC6000s and an Allen & Heath Xone:96) and two monitor speakers on desk stands, turned towards the DJ.

**Right-click** a fixture on the stage for **Show details**, **Aim at dance floor** or **Remove from stage**. A removed fixture returns to the list; placing it again puts it back on the same spot.

![Context menu on a fixture](screenshots/context-menu.png)

Fixture positions and scenery are saved separately for each Maestro Stage in this browser. In **Art-Net in**, the viewer lights only the fixtures on the selected universe. USB fixtures remain available in Simulation. If multiple Stage outputs claim the selected universe, change the patch so it has a unique Art-Net output.

### Build a fixture profile from a manual

1. Open **More (⋯) → Fixture profiles** from the stage. Choose a catalog draft or select **Read PDF manual** and open the manufacturer’s text PDF. Extraction uses local Poppler and reads up to the first 120 pages of files up to 12 MB. Scans without selectable text need OCR first. Tables the parser cannot read completely are skipped.
2. Select each DMX mode. Confirm channel order, addresses within the mode, role and proposed defaults against the cited chart. Expand **Manual values** to see the original value ranges. Maestro types and defaults are editable.
3. **Compare Maestro JSON** loads a previous export side by side. Compare identical mode sizes carefully where the fixture has more than one personality with the same channel count. Include only the modes that belong to your hardware revision.
4. Mark every included mode reviewed to enable **Download Maestro JSON**. In Maestro choose **Fixture Profiles → Add Profile → Upload Profile File**. The import adds a profile to the library. Follow [Add a fixture](#add-a-fixture) to patch an instance of that profile on the active Stage.

The catalog includes Ayra Compar 50, Showtec Shark Beam FX One, LightmaXX Nano Spot ARC, BeamZ BBP94 and MHL74, Laserworld CS-1000RGB MK3 and JEM ZR25. The laser export keeps its defaults off. A decoder needs an exact manufacturer and model before a profile can be reviewed.

## Show and cues

![Program: cue list, stage and cue editor above the track rehearsal](screenshots/show-cue-editor.png)

### Browse cues in fullscreen or with hidden panels

While Maestro Preview is active, the fullscreen bar identifies the preview and locks show transport. A preview started here displays its name when the returned parameters match. Stop Preview to resume cue navigation.

With **Fullscreen** or **Hide panels** on, move the mouse or touch the screen to bring up a small bar at the bottom: the show, *Cue n / N · name*, and big **‹** and **›** buttons. It fades after about 3 seconds without input, so the picture stays clean. The keys work while it is hidden too:

- **←** / **→**, or **Page Up** / **Page Down** (what most presentation clickers send): previous / next cue.
- **Home** / **End**: first / last cue of the show.

These do exactly what **Previous cue** and **Next cue** in **Setup › Maestro** do: the step goes to Maestro, which plays that cue. They never go past the first or last cue and never change the show (Home and End start that cue in the show that is loaded). In this mode ← → step cues instead of walking in 3D; ↑ ↓ still walk forward and back. Escape brings the panels back.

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

Open **Setup › Signal**: press **S**, or click **Art-Net** (or **Source**) in the signal chain.

- **Simulation** plays a cue without Art-Net: the one Maestro plays, any cue you choose, or the cue you are editing. Patterns, palettes and sliders come from Maestro; the movement is approximated with a steady 124 BPM pulse. Moving heads always aim at the dance floor in front of the booth, within Mover Range and at Mover Speed.
- The simulation keeps what Maestro holds fixed on the Stage (for example a fixed Dimmer or Shutter, a lens or prism channel at 0) and keeps moving heads inside the share of pan and tilt Maestro may use. FX snapshots from FX Palettes are not simulated.
  Maestro palettes keep White, Amber and UV values separate when the fixture has those channels. **Use white emitter for RGB neutrals** approximates RGB-to-RGBW in the viewer. Calibrated amber and lime upmixing depends on the fixture. UV is shown as a channel value when supplied by the palette.
- **Art-Net in** shows the DMX values Maestro really sends. Add this computer as an Art-Net node on a copy of your Stage, patch the fixtures to that output at the same addresses, then choose the sender and universe. See the [MaestroDMX Art-Net guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000252041-art-net-and-maestrodmx).

### Players on the network

**Players on the network** (**Setup › Decks**, or click **Decks** in the signal chain) lists the Engine DJ players this computer hears, with model, board, firmware and address, and a **Web console** link to each player's EngineX console (port 8080). Players announce themselves about once a second (StageLinq discovery, UDP 51337); the viewer only listens. Without a DHCP server on the network, players pick a new 169.254 address after a restart, and this list follows them. On a Mac that is on Wi-Fi and cabled to the players at the same time, macOS would send those addresses over Wi-Fi; the viewer sends one empty packet over the cable a player was heard on, so the link opens.

### How light is drawn

Each light is drawn by its colour and its output separately, on a perceptual scale, so a PAR at 10% reads as a faint coloured light rather than a dark one. Fixture models differ in strength (a Shark Beam outshines a compact PAR), a narrow beam makes a smaller, brighter pool and a brighter shaft in haze, and overlapping pools add up. Lit lenses glow, and bright light blooms softly into its surroundings. The haze drifts: a slow smoke texture thins the scattered light in patches, more so with more **Preview haze**. A laser is drawn as a fan of thin beams in its colour that end in sharp dots where they land on a wall or the floor, or fade out in the haze. By default a laser shines over the audience: its fan passes about 2.6 m above the middle of the dance floor and keeps rising (at most 15° up). A laser you place from the fixture list stands 2.2 m high (its lens, as **Height (m)** shows), as on a tripod. Set its own **Downward tilt** (negative aims upwards) and **Heading** under **Edit layout → Beam and movement range**; both are stored in the layout. The CS-1000RGB MK3's operation channel selects Off at 0–49, Sound-to-light at 50–99, Stand-alone at 100–149 and DMX at 150–255. For either autonomous mode the inspector shows unknown output and omits the fan. A fixed Stage mode also applies in Simulation. In DMX mode the preview uses the colour, offsets, rotation and size channels to approximate the fan. The fan always spreads to both sides of where the laser points, and the zone's movement swings it left and right of centre, which is a likeness rather than its exact pattern. A fixture with a colour wheel (a `COLOR_WHEEL` channel on the Maestro Stage, such as the Laserworld CS-1000RGB MK3) is drawn only in the colours its wheel has, never in a mixed palette shade. In the simulation the palette colour snaps to the nearest wheel colour: the closest by RGB, with white folded in and both at full brightness, skipping "Original colour" and automatic effects. That is a best guess at how Maestro picks a wheel colour, so a warm gold may show as yellow or red. On Art-Net in the wheel channel's value is read after the fixture's manual where the viewer knows it (for the CS-1000: 0–24 original colour, 25–49 purple, 50–74 red, 75–99 yellow, 100–124 green, 125–149 cyan, 150–174 blue, 175–199 white, 200–224 automatic effect), else from the Stage's wheel. Original colour and automatic effects are no single colour and show as a slow cycle through the wheel's colours. The inspector names the wheel colour next to the channel. A fixture with a **Prism** channel splits its beam into thinner copies around the axis (0–7 out, then 3, 4, 5, 6 or 8 facets), turned by a **Prism rotation** channel. A **Gobo** channel lays a pattern into the pools on floor and walls (0–7 open, then dots, star, ring and breakup in turn, every 16 values) and breaks the beam up into shafts in the haze, turned by **Gobo rotation**. For both rotation channels, 0–127 sets an angle, 128–191 turns clockwise and 192–255 counterclockwise, slow to fast. Without the fixture's manual these ranges are a general guess; the Shark Beam FX One keeps its own three-lens Beam effect. A shutter or strobe channel on any fixture flashes the light, so Maestro's strobe cues show; without the fixture's manual the viewer assumes 0–9 (and the value Maestro holds when the shutter is open) is open and higher values strobe faster. **Preview haze** sets how much of the beams you see in the air.

### Showtec Shark Beam FX One

The Shark's channels follow the DMX table in its manual (8- and 16-channel modes use the same values). The inspector names what each value does, for example *Zoom · 32°* or *Beam · ↻ 40%*.

| Channel | Values |
| --- | --- |
| Zoom | 0–255: from small to big, drawn as a 4–60° beam |
| Beam (the three front lenses) | 0: closed, one beam · 1–100: the three beams open up to 90° · 101–133: bouncing between closed and open, slow to fast · 134–194: counterclockwise rotation, fast to slow · 195–255: clockwise rotation, slow to fast |
| Strobe/Shutter | 0–9 and 251–255: open · 10–250: strobe from low to high frequency (up to 20 Hz) |
| Color Macros | Only with Strobe/Shutter at 251–255. 0–10: off · 11–150: fixed colours (Red, Green, Blue, White and their mixes) · 151–200: colour switch · 201–255: colour flow |

The manual gives no spread while the lenses rotate, so the viewer draws the turning beams 30° open. On Maestro these channels are usually fixed on the Stage or set by FX snapshots; in Simulation the Stage values apply (a Beam of 0 is one closed beam), and **Art-Net in** shows what the FX Palettes send.

## Rehearse a track in 3D

The track rehearsal sits at the bottom of **Program**. Section, show, cue, markers, Lexicon and navigation fold into a drawer above the waveform; it opens while the pointer or keyboard is in the panel, while you edit a marker, or always with **Keep tools open**.

1. Choose **Program → Open track…** and pick a local recording. You can select its Lightstage design file alongside it or drop both onto the stage. A previously saved timeline takes precedence. **Open prepared show…** appears when the viewer has a recording and design configured together.
2. Click the waveform or play to the start of a section. Choose **Section**, **Show**, and **Cue**, then click **Add at playhead**. Use **Studio cues** for a first rehearsal offline. When connected, the show menu also lists the shows saved on Maestro.
3. Add markers for the build-up, break and drop. Play through them or scrub backwards. Each marker selects its cue from that point until the next marker. Before the first marker the stage is dark; with no track loaded it shows the cue in the editor. Place a marker at 0:00 for an opening look.
4. Click a marker below the waveform to jump to it. **Update marker** saves its section and cue. **Move here** moves the selected marker to the playhead. **Delete** removes it.
5. Check the estimated **BPM** and use **Set beat 1 here** on a downbeat to line up the grid and marker snapping. The lights respond to the recording itself.

The track clock drives the simulated cues, movement and beam effects in 3D. Playback, seeking and marker edits act locally. The browser saves the timeline and a snapshot of each linked cue and its palettes on this computer. Reopen the same recording at the same viewer address to recover it, including offline. After editing a cue in Maestro, select its current version and use **Update marker** to refresh its saved look. The existing Lexicon assignment links a whole show to a track for live use.

With the stage focused, **Space** plays or pauses and **M** adds a marker. With the waveform focused, **← / →** seeks one second and **Shift + ← / →** seeks a tenth of a second.

**Beatgrid** draws bar numbers and beat divisions on the waveform. **Full track** shows fewer lines on a long recording. Switch **Zoom** to **8 bars** to follow a phrase or **2 bars** to see every beat. The position readout gives the current bar and beat. **Snap to beat** aligns new or moved markers. The grid uses the local tempo and first beat for this recording.

Use **Prev** and **Next** to step between markers. Click the current cue name to select it for editing. **Editing** identifies the marker that **Update marker** and **Move here** affect. **Loop transition** repeatedly plays the two bars before and after the selected marker. Click it again to release the loop.

### Design a show for one recording

1. Open your audio in **Rehearse**. In **Design track…**, choose **Melodic techno**, **Progressive house** or cues from the show selected on the timeline. **Suggest sections** compares sustained bass, energy and treble around phrase changes. Quiet or repetitive material can produce few suggestions. Check their timing against the recording.
2. Choose **Audition** to hear a section and see its proposed cue. Closing the design returns you to your previous playback position. **Add markers** keeps existing markers, including any already at a suggested time. Use the timeline controls to change a section or cue.
3. **Export design** downloads a shareable JSON file with the timeline, tempo, first beat and cue snapshots. The audio stays on your computer. To rehearse a design someone has prepared for you, open the exact audio file, select **Import design…**, then audition it. **Import timeline** applies it. **Replace timeline** replaces an existing design for that recording.
4. Choose **Floor coverage** at a marker to see where the central beams of the placed, enabled moving heads and PARs land across the whole section. Each percentage uses lit samples from that fixture. **Inspect miss** pauses at its first sampled miss. Check the booth position and dance-floor dimensions in the layout first. The map samples the simulated beam axes and uses the room geometry, so photometric spread, split beams and physical alignment require a separate check.

The melodic design reserves broad moving heads for the releases. Breaks retain an environmental wash, builds open the PARs, and the strongest proposed return gets a colour accent. The progressive design uses a beat-driven PAR chase. **Cues from selected show** ranks the actual cues by their zone brightness, intensity and motion. These are starting points for your review. A shared track design opens locally and can also carry entirely new cue snapshots.

Open **Setup › Signal** and expand **Signal diagnostics** to check the Stage, controller, input, selected fixture and placement. In **Art-Net in**, the frame age measures time since the receiver accepted a packet for the chosen stream. Fullscreen keeps the active Stage, signal and controller Preview visible. The fixture placement list includes the reported mode and DMX address range.

During rehearsal, fixtures with **Audio Reactivity** enabled respond to measured bass transients and sustained energy from the recording. **Beam**, **Dance** and other rhythmic patterns emphasize the kick. Softer washes follow the slower energy envelope. Scrubbing or looping the same passage replays the same accents. This is a preview of the lighting response. Use **Art-Net in** to see the frames Maestro actually sends.

### Rehearse with Lexicon hot cues

**From a Lexicon playlist.** With Lexicon connected, Rehearse shows a **Lexicon · Lightstage…** menu next to **Open track…**. It lists the tracks of the playlist named by `--lexicon-playlist` (default *Lightstage*); make that playlist in Lexicon and drag the tracks you want to light into it. Choose a track: the viewer reads its audio file from disk and loads Lexicon's beatgrid and hot cues straight away. The menu searches as you type. Under **Switch playlist** at the bottom you can choose any other playlist or smartlist; this browser remembers it. A track whose file is not on this computer is greyed out, and the menu names the drive that is not connected. The viewer only serves audio files of tracks in the chosen playlist.

**The music plays in Lexicon.** A track you choose from that menu is loaded into Lexicon's own player, so you hear it where you always do, and Maestro can hear the same output. The label **Playing in Lexicon** shows this. Rehearse follows Lexicon's position (within about a tenth of a second) and drives the timeline and the lights from it; the viewer keeps the file loaded only for the waveform and its analysis, with its own sound off. Play and pause in Rehearse or **Setup › Maestro**, seeking on the waveform, hot cue pads and the transition loop all steer Lexicon's player; play, pause or seek in Lexicon and Rehearse follows. If Lexicon loads another track, Rehearse stops following and says so; choose the track again to follow it. Leaving Rehearse pauses Lexicon. A file you open with **Open track…** still plays in the viewer itself.

**A file you open yourself.** Open the audio in Rehearse, select that recording in Lexicon, and choose **Use Lexicon grid & hot cues**. The viewer checks filename, file size when supplied and duration. The source label shows **Incoming** for a record still in Lexicon’s preparation queue. **Refresh from Lexicon** reads the same record after pad or grid edits. Imported pads jump straight to their position while retaining play or pause. Their letters appear on the waveform alongside your lighting markers. Imported tempo changes drive the grid, beat snapping and the two-bar transition loop. Editing BPM or choosing **Set beat 1 here** switches to a manual grid. Refresh to use Lexicon again. Exporting a track design includes its library preparation for offline rehearsal.

### Record and replay a Maestro passage

In **Setup › Signal** (or click **Art-Net** in the signal chain), select **Art-Net in**, choose the sender and universe, then open **Art-Net Record & Replay**. **Record this stream** records the received frames at packet arrival. Press **Stop recording → Review capture** to replay, pause or seek and inspect the fixtures in 3D. **Save capture** downloads it for another session. **Open capture…** requires the same Stage and channel patch. **Setup › Files and support** and **⌘K** have **Open capture…** and **Review last capture** too; you play, seek and save under **Setup › Signal**. You can change the camera and the placement. Recording stops at ten minutes or 30,000 frames. Replay has its own clock and indicates a signal gap once a stream has been silent for three seconds. Captures contain lighting data.

## Music, Lexicon and haze

- **Music to Maestro** (in Setup) plays a local file through this computer's output. The play button chooses a file the first time; click the track name for its position and to choose another file. Patch that output to Maestro's Line In for audio-reactive cues.
- The **link** button next to Load Show (in **Setup › Maestro**) assigns the chosen show to a Lexicon track: connect Lexicon, search or use the selected track, then **Assign show to track**. The viewer writes a `[licht:…]` marker in the track comment and a tag in the MaestroDMX category.
- **Preview haze** (in the View popover, the chip at the bottom right of the stage) only changes how visible the beams are in the viewer. It does not control a fog machine (Maestro calls that Fog).

## Keyboard and mouse

| Action | How |
| --- | --- |
| Live, Program, Setup | L, P, S |
| Front, Plan, 3D | 1, 2, 3 |
| Show view (fullscreen without controls) | F; Esc leaves it |
| Search everything | ⌘K / Ctrl+K |
| Context menu on the selected fixture | Right-click, or ⇧F10 / the context-menu key with the stage focused |
| Walk in 3D | Arrow keys with the stage focused (in fullscreen or with hidden panels, ← → step cues; ↑ ↓ still walk) |
| Previous / next cue in fullscreen or with hidden panels | ← / →, or Page Up / Page Down (presentation clicker); Home / End for the first / last cue |
| Dropdown lists | Space, Enter or ↓ to open; arrows, Enter, Escape; type to jump |
| Palette picker | Type to search; ↑↓ by row, ←→ by card, Enter to choose |
| Close a menu or popover | Escape or click outside |
| Open a Setup step or the View popover | Tab to it, then Enter or Space |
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
| No players under Players on the network | Is the computer cabled to the same switch as the players, and is UDP 51337 free? Engine DJ on this computer can share the port. |
| A fixture shows “Disabled on Maestro” | Check in Maestro’s Patcher whether the fixture has an enabled output and is enabled. For live Art-Net, also check that the viewer is on the fixture’s universe. |
