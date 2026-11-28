# Lightstage Viewer

A small, receive-only stage visualizer for programming lights on a computer. The Dutch-language interface draws moving heads with directional beams, individual PARs and wide floodlights. Click an instrument to inspect its DMX slots. The bundled example works offline in demo mode.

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

## Arrange your stage

Choose **Opstelling bewerken**. Switch between **Plattegrond** (top view, drag to move) and **Podium** (audience view with elevation). Use the object dropdown for fixtures that overlap or have not yet been placed. Enter X, Y and height in metres. Positive Y points towards the audience. Use the direction control to aim the schematic light footprint (0° towards the audience, 90° to the right).

Add a booth, dance floor, lighting stand with a bar, or truss totem. Attach a fixture to a support and set offsets relative to its top. Moving the support carries all attached fixtures; changing a bar’s width scales their spacing. Detaching a fixture or deleting its support preserves the fixture’s world position. Uncheck **In podiumbeeld** to keep an unplaced fixture in the patch. Duplicate an existing fixture to add another of that model. The copy proposes the first free contiguous DMX block; enter its actual start address to match your controller. A laser fixture is displayed as a housing and channel monitor.

Changes are kept in this browser for the server’s startup rig. Choose **Rig downloaden** to keep a portable JSON copy and **Open rig** to load it later. Existing normalized-coordinate rigs are imported automatically.

## Define a rig

Copy [the example rig](web/example.json), change its patch, then choose **Open rig** in the browser or supply it on startup:

```sh
python3 viewer.py --rig path/to/rig.json --open
```

Each fixture specifies a name, kind (`moving`, `par`, `flood` `laser` or raw `monitor`), a one-based start address, either a metric `position` object or legacy normalized stage coordinates `x` and `y` (0–1), and an ordered list of DMX channel names. Use one rig per universe. Each channel entry corresponds to one DMX slot, including unused slots. The preview understands `R`, `G`, `B`, `W`, `Amber`, `Dimmer`, `Pan`, `Tilt`, `PanFine` and `TiltFine`. Other names remain visible in the inspector. Fine channels are optional. Fixtures without a dimmer derive intensity from the colour channels.

The illustration approximates colour, output and motion. Geometry, suspension angles and optical response are schematic. Shutter, strobe, gobo, UV and zoom are shown only as raw values. Demo looks are generated locally. A rig file describes addresses and geometry, not a Maestro show export. The HTTP interface binds to loopback and serves only the viewer assets and selected rig.

## Development

Run the protocol regression tests with `python3 -m unittest -v`. The UI is plain HTML, CSS and JavaScript. MIT-licensed. Independent project.
