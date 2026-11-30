# Lightstage Viewer for MaestroDMX

A stage visualizer, cue editor and show companion for the **MaestroDMX** lighting controller. It reads your fixtures from the Maestro Stage, shows the rig in Front, Floor plan and 3D, follows the show and cue Maestro is playing, and lets you edit cues with Maestro's own Preview. It runs locally, with Python only: no install, account or cloud.

![Lightstage Viewer in Live: the 3D stage with the playing cue, the next cue and the zone colours, and the signal chain at the top](docs/screenshots/hud-3d.png)

## What it does

- **Maestro Stage as the source.** Fixtures, DMX patch, channel names and zones come from MaestroDMX over MCP. Patch new fixtures in Maestro; the viewer picks up changes to the active Stage automatically. You place the fixtures once by dragging them onto the floor plan, with snapping into rows like a lighting bar, and aim them per fixture or group.
- **Zones, not channels, first.** Like Maestro itself: per zone a Pattern, Colour Palette and sliders such as Brightness and Excitement. The DMX inspector is there for checking.
- **Show and cue control.** The playing show and cue, Previous/Play/Pause/Next, and Load Show.
- **Cue editor with Preview.** Change patterns, palettes and sliders, try them on the lights with Maestro's cue preview, and save one cue at a time after an automatic Download Show backup.
- **Simulation from your real cues**, or **Art-Net in** for the DMX values Maestro actually sends.
- **Track rehearsal in 3D.** Open an audio file, mark build-ups, breaks and drops on its waveform, and assign a Maestro cue to each section. Play or scrub to see the corresponding look. Markers and cue snapshots are saved in this browser for offline playback.
- **Track-specific show design.** Audition section suggestions in melodic techno or progressive house, use your Maestro cues, and exchange designs for the same recording. Inspect the simulated dance-floor coverage of each section. [Track design guide](docs/user-guide.md#design-a-show-for-one-recording)
- **Recognisable fixtures and scenery** in 2D and 3D: moving heads (upright or bolted to the front of a truss), PARs, uplights, spots, laser and fog, on tripod stands and truss towers, with the DJ gear on the booth. Light reads like light: hue and output drawn separately, stronger fixtures brighter, narrow beams as bright shafts in haze, overlapping pools adding up, a dark room in 3D so the light carries the picture (with a glossy floor that mirrors the lenses and beams), walls that catch the light, smoke drifting through the beams, laser fans that shine over the audience (tilt and heading per laser) and land as dots on the walls, prisms that split a beam into 3–8 facets, gobo patterns in the pools and shafts in the haze, strobe on any fixture with a shutter channel, and a Cinematic camera that moves between shots of the room on its own.
- **Lexicon and Engine DJ**: assign a show to a track as a `[licht:…]` marker for the EngineX Maestro mod.

| Front | Cue editor |
| --- | --- |
| ![Front view from the audience](docs/screenshots/front-view.png) | ![Program: cue list, stage and cue editor above the track rehearsal](docs/screenshots/show-cue-editor.png) |

## Quick start

Enable MCP on your MaestroDMX, then run from this folder (Python 3.9 or newer):

```sh
python3 viewer.py --maestro http://maestro.local:8888/mcp --open
```

The interface opens at http://127.0.0.1:8317. Close it with Ctrl+C.

To open a prepared track with its lighting design, add `--rehearsal-track "track.mp3" "track.lightstage.json"`. Repeat the option for additional tracks. Rehearse offers them under **Open prepared show…**.

No Maestro at hand? Try the demo controller with a fictional club:

```sh
python3 tools/demo_maestro.py
python3 viewer.py --rig docs/demo/demo-layout.json --maestro http://127.0.0.1:8398/mcp --open
```

## Documentation

- [User guide](docs/user-guide.md): the screen, views, placing fixtures, show and cue editing, simulation, Art-Net, music, Lexicon, keyboard and troubleshooting.
- [Architecture](docs/architecture.md): server, API, safety rules for writing to Maestro, frontend modules and tests.

## Fixture profiles from PDF

To add a fixture that is already in Maestro’s library, use **Stage → Patcher → Add Fixture** in Maestro. Lightstage picks up the active patch. For a new profile, open **More (⋯) → Fixture profiles** from the stage or visit `/profiles`. Choose a catalog fixture or use **Read PDF manual** to extract DMX tables from a text PDF. On macOS install Poppler with `brew install poppler` if `pdftotext` is missing. See the [fixture review workflow](docs/user-guide.md#build-a-fixture-profile-from-a-manual).

## Art-Net in

1. Put MaestroDMX and the computer on the same Ethernet network.
2. On a copy of your Stage, add the computer's IP as a **manual unicast** Art-Net node and patch the fixtures to that output at the same addresses. Check the universe offset.
3. In the viewer, open **Setup › Signal** and choose **Art-Net in** and the sender and universe. Missing slots show as a dash; after three seconds without frames the picture clears.

On a shared lighting network, pass `--artnet-source <Maestro IPv4 address>` to accept frames from that sender only. Art-Net itself carries no sender authentication.

See the [MaestroDMX Art-Net guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000252041-art-net-and-maestrodmx) and the [Art-Net specification](https://art-net.org.uk/downloads/art-net.pdf).

## Lexicon and Engine DJ

With Lexicon 1.12+ and its Local API enabled, use the link button next to **Load Show**, click **Connect Lexicon** and approve the viewer in Lexicon (custom port: `--lexicon-port PORT`). Search for a track or use the one selected in Lexicon, then **Assign show to track**. In Rehearse, a menu lists the tracks of your Lexicon playlist *Lightstage* (or another, `--lexicon-playlist NAME` or chosen in the menu) and opens one with its beatgrid and hot cues. The viewer adds a tag in the **MaestroDMX** category and a `[licht:…]` marker in the comment. Sync the comment to Engine DJ and export the library; the EngineX Maestro mod requests the show at its phrase boundary. [Lexicon Local API](https://www.lexicondj.com/docs/developers/api)

## Layouts without Maestro

Copy [the example rig](web/example.json), change its patch and start with `--rig path/to/rig.json`, or open it with **More (⋯) → Open layout file…**. Each fixture has a name, a kind (`moving`, `par`, `flood`, `laser` or `monitor`), a one-based start address, a metric `position` (or legacy `x`/`y` from 0 to 1) and an ordered list of channel names, one per DMX slot. The preview understands `R`, `G`, `B`, `W`, `Amber`, `Dimmer`, `Pan`, `Tilt`, `PanFine` and `TiltFine`; other names are shown in the inspector. `showScenery: true` shows the scenery: tripod stands with a T-bar (drawn after König & Meyer lighting stands) and truss towers with a 45 × 45 cm black floor plate and a top plate the size of the truss; `enabled: false` leaves a fixture out. Use one layout per universe. **Download layout** saves a portable copy.

## Limits

The picture approximates colour, output and movement. Geometry, suspension angles and optics are schematic; shutter, gobo, UV and zoom are shown as values, except for the Shark Beam FX One, whose zoom, lens effects, strobe and colour macros follow its manual. The simulation approximates Maestro's patterns with a steady beat. The viewer receives Art-Net and changes Maestro only through the show, cue and Preview actions you choose. The HTTP interface binds to 127.0.0.1 and accepts those actions only from its own page.

## Development

```sh
python3 -m unittest -v
node test_geometry.mjs
node test_stagelink.mjs
```

Plain HTML, CSS and JavaScript; no build step. See [Architecture](docs/architecture.md).

## Support

Lightstage Viewer is free. If it helps your shows, you can [buy me a coffee via PayPal](https://www.paypal.com/donate/?business=contact%40floris.pro&currency_code=EUR).

## Licence

Code: MIT, see [LICENSE](LICENSE). Documentation, screenshots and demo data in `docs/`: [CC BY 4.0](docs/LICENSE.md). © 2026 Floris van Woudenberg.

Independent project, not affiliated with or endorsed by MaestroDMX, Lexicon, Denon DJ / Engine DJ or the fixture manufacturers named in the drawings. Product names are used only to describe compatibility.
