# Lightstage Viewer

A small, receive-only stage visualizer for programming lights on a computer. The desktop interface draws moving heads with directional beams, individual PARs and wide floodlights. Click an instrument to inspect its DMX slots. The bundled example works offline in demo mode.

## Run locally

With Python 3.9 or newer installed, run from this directory:

```sh
python3 viewer.py --open
```

The browser interface runs at http://127.0.0.1:8317. The receiver listens for ArtDmx over IPv4 on UDP 6454. Close the server with Ctrl+C. No dependencies, cloud services or account are required.

## Preview a show

1. Put the lighting controller and computer on the same Ethernet network.
2. Add the computer’s Ethernet IP as a **manual unicast node** on the controller. Select the universe carrying your fixture patch. If the fixtures already use Art-Net, add the viewer as an additional destination for that output.
3. On MaestroDMX, a physical DMX patch and an Art-Net patch are separate. For computer-only programming, use a copy of your stage and patch the fixtures to its Art-Net output at the expected addresses. Check the controller’s universe offset.
4. Load your rig, select **Live Art-Net**, and choose the sender and wire universe. Auto follows only when exactly one stream is available. Change one dimmer and compare its slot with your controller. After three seconds without a frame, the viewer clears the live picture. A missing slot appears as a dash.

Read the [MaestroDMX Art-Net guide](https://maestrodmx.freshdesk.com/support/solutions/articles/153000252041-art-net-and-maestrodmx) and [Art-Net specification](https://art-net.org.uk/downloads/art-net.pdf) for routing details. EngineX OSC show changes can operate alongside the viewer. The visualizer reads DMX values computed by the lighting controller.

To play a track from the viewer, open **Music playback**, choose a local audio file, and press Play. The browser sends sound to the computer's audio output. Connect that output to MaestroDMX's stereo RCA line input and select an audio-reactive cue. You can also play from another app using the same output. Check the incoming signal in MaestroDMX under **System → Audio**. [MaestroDMX audio setup](https://maestrodmx.freshdesk.com/support/solutions/articles/153000069597-configuring-audio)

## Assign a Maestro show to a Lexicon track

Start with `--maestro http://maestro.local:8888/mcp` to enable the show dropdown. Under **Lighting show**, use **Activate show** to load and play a saved show. With Lexicon 1.12+ running and its Local API enabled, open **Assign to a Lexicon track**, click **Connect Lexicon** and approve Lightstage Viewer in Lexicon. If Lexicon uses a custom API port, pass `--lexicon-port PORT`.

Find a track by title or select exactly one in Lexicon and click **Use selected Lexicon track**. Pick a show and click **Assign show to track**. The viewer assigns a Custom Tag from the **MaestroDMX** category and updates the `[licht:…]` marker in the track's **Comment**. Sync the comment to Engine DJ and export the updated library to the deck. Use the EngineX Maestro mod build that supports show IDs in light tags. The mod reads the comment and requests the show at its configured phrase boundary. [Lexicon Local API](https://www.lexicondj.com/docs/developers/api)

## Arrange your stage

Use the **Haze** slider to adjust beam visibility and soften the edges of the light on the floor. At 0% the floor still receives light. The setting is shared by the stage views and saved in your browser.

Select **Fullscreen** in the lower-right corner of the stage preview. Press Escape to return to the lighting desk.

Choose **Edit rig**. Switch between **Floor plan** (top view, drag to move) and **Stage** (audience view with elevation). Use the object dropdown for fixtures that overlap or have not yet been placed. Enter X, Y and height in metres. Positive Y points towards the audience. Use the direction control to aim the schematic light footprint (0° towards the audience, 90° to the right).

Each fixture has an absolute lens position (X/Y and height above the floor). Groups are named logical collections. Changing membership leaves geometry and patch untouched. The group editor can translate placed members by the same XYZ offset. Booth and dance floor objects provide camera references. Stands and truss are optional scenery. Older rigs with mounts are converted to absolute fixture coordinates on import.

Use **3D** for a perspective view from the booth or dance floor. Drag to look around and focus the canvas to walk with arrow keys. Eye height is adjustable. Colours and movement use the active mode in demo or live Art-Net. The preview renders soft beams in light haze and projects feathered pools of light onto a flat floor. Its centre coordinates are in metres. The model does not account for blocking by objects, optical losses, or automatic fixture programs. Set mounting yaw, downward pitch, spread and signed pan/tilt travel to match your installed fixtures. The initial values are schematic. Laser output stays a channel monitor.

Select a fixture and choose **Fixture mode**. A mode defines an ordered list of slots, including different personalities with the same channel count. Import a Maestro fixture-profile JSON or define a named mode with channel labels. A count alone creates raw inspector slots. Mode changes keep the start address, report address overlap, and reject a range crossing slot 512. No configuration is sent to a controller or light. Generic fixtures can be added directly; assign the physical profile before using them live.

Changes are kept in this browser for the server’s startup rig. Choose **Download rig** to keep a portable JSON copy and **Open rig** to load it later. Existing normalized-coordinate rigs are imported automatically.

## Define a rig

Copy [the example rig](web/example.json), change its patch, then choose **Open rig** in the browser or supply it on startup:

```sh
python3 viewer.py --rig path/to/rig.json --open
```

A rig can set `showScenery: true` to show stands and truss on load. An optional fixture field `enabled: false` excludes it from light output and patch overlap warnings. Each fixture specifies a name, kind (`moving`, `par`, `flood` `laser` or raw `monitor`), a one-based start address, either a metric `position` object or legacy normalized stage coordinates `x` and `y` (0–1), and an ordered list of DMX channel names. Use one rig per universe. Each channel entry corresponds to one DMX slot, including unused slots. The preview understands `R`, `G`, `B`, `W`, `Amber`, `Dimmer`, `Pan`, `Tilt`, `PanFine` and `TiltFine`. Other names remain visible in the inspector. Fine channels are optional. Fixtures without a dimmer derive intensity from the colour channels.

The illustration approximates colour, output and motion. Geometry, suspension angles and optical response are schematic. Shutter, strobe, gobo, UV and zoom are shown only as raw values. Demo looks are generated locally. A rig file describes addresses and geometry, not a Maestro show export. The HTTP interface binds to loopback and serves only the viewer assets and selected rig.

## Development

Run the protocol regression tests with `python3 -m unittest -v`. The UI is plain HTML, CSS and JavaScript. MIT-licensed. Independent project.
