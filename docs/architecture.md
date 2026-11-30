# Architecture

Lightstage Viewer is a Python standard-library server with a plain ES-module frontend. There is no build step. Optional PDF extraction uses Poppler’s `pdftotext`.

```
Browser (web/)  ──HTTP 127.0.0.1──▶  viewer.py  ──MCP (JSON-RPC over HTTP)──▶  MaestroDMX
      ▲                                  │  └────Lexicon Local API──────────▶  Lexicon
      └──────── /frame (DMX slots) ◀─────┴── UDP 6454 ◀── Art-Net from Maestro
```

## Server

| File | Role |
| --- | --- |
| `viewer.py` | HTTP server bound to 127.0.0.1, Art-Net receiver on UDP 6454, static assets, API routing. |
| `players.py` | Lists Engine DJ players from their StageLinq announcements on UDP 51337 (`/api/players`); on macOS it routes each link-local player over the interface it was heard on. |
| `showlink.py` | `Maestro` (MCP client for the Stage, fixture mode names, playback and cue edits) and `Lexicon` (track search and tagging). |
| `fixture_manual.py` | Extracts proposed DMX modes from PDF tables for review and JSON export. |
| `tools/demo_maestro.py` | A fictional Maestro for demos, screenshots and development. |

### API

The HTTP server accepts only the loopback host names `127.0.0.1:<port>` and `localhost:<port>`. GET requests reject cross-site browser requests through `Sec-Fetch-Site`. POST requests require the page’s own `Origin` and `X-Lightstage-Action: 1`. JSON POST bodies have a 32 KB limit, and the fixture manual route accepts PDFs up to 12 MB.

| Route | Method | Purpose |
| --- | --- | --- |
| `/frame?stream=` | GET | Latest Art-Net slots for a sender/universe and the age of the last accepted packet in milliseconds. |
| `/api/capture-start`, `/api/capture-stop` | POST | Start or finish one bounded receiver-side recording of the selected stream. |
| `/api/capture-status`, `/api/capture?id=…` | GET | Capture status and the finished recording with monotonic offsets, sequences and base64 slots. |
| `/api/rehearsal-files`, `/prepared/<index>/audio`, `/prepared/<index>/design` | GET | Prepared audio/design pairs explicitly supplied on the command line. The browser selects a fixed numeric index. |
| `/rig.json` | GET | The layout passed with `--rig`. |
| `/api/players` | GET | Engine DJ players heard on the network: address, model, board, firmware and web console link. |
| `/api/stage` | GET | Reads patch records, channel order, mode names when available, and fixture groups from the active Maestro Stage. The browser expands fixture repeats. |
| `/api/fixture-manual` | POST | Reads a PDF locally and returns a draft for review in `/profiles`. |
| `/api/playback` | GET | Playing show and cue, status, preview flag and per-zone look with palette colours. |
| `/api/shows` | GET | Saved shows. |
| `/api/show?id=` | GET | One show with cues, zone names, palettes and pattern manifests. |
| `/api/activate` | POST | Load and play a show. |
| `/api/transport` | POST | `next`, `previous`, `play`, `pause`, or `start` with `showId` and `cueId`. |
| `/api/preview` | POST | Preview a changed cue (`showId`, `cueId`, `change`). |
| `/api/preview-end` | POST | End the preview. |
| `/api/cue` | POST | Save the change to one cue, or `asNew`. Makes the Download Show backup first. |
| `/api/tracks`, `/api/selected-track`, `/api/lexicon-status`, `/api/pair`, `/api/assign` | | Lexicon. |

### Safety rules for writing to Maestro

- Only `update_cue` and `add_cue` change a show; `show_update` (full replace) is never used.
- `merged_cue` applies a whitelist of cue and zone fields to the cue as stored on Maestro, with a type check per field (numbers 0–1, booleans, known shapes, bounded strings). Fields the user did not change are not sent.
- Before the first save of a show in a session, `export_show` is written to the backup folder (mode 0600). A failed backup cancels the save.
- Preview uses Maestro's `show_preview_cue`, is sent one request at a time, and is ended when a request fails or the page goes away.
- MCP replies of an unexpected shape become a 422/502 JSON error, never a dropped connection.

## Frontend

| Module | Role |
| --- | --- |
| `app.js` | Render loop, panels, inspector, music player, startup and periodic Stage sync while the viewer is visible. The 2D views draw all haze beams into one layer that `softLayer` blurs once per frame; behind the Show workspace the stage is drawn at about 12 frames a second; the DMX channel rows are reused and only updated while the section is open. |
| `stagelink.js` | Refreshes the patch from Maestro and carries over layout details by fixture ID, then name, then unambiguous address. |
| `profiles.js`, `profile-export.js` | Review PDF-derived channel tables and download a Maestro fixture profile after confirming each included mode. |
| `layout.js` | Metric layout, 2D cameras (Front, Floor plan), structures, snapping and guides. |
| `scene3d.js` | 3D projection, beams with haze and floor pools, model housings, Show mode (dark room) with floor sheen, walls from `roomOf` (cone sections on each plane, `section`, `rayExit`), laser fans (`laserFan`), prism facets (`prismFacets`), procedural gobo masks, the cinematic camera (`cinematicShots`, `blendPose`, `cinematicPose`), and one bloom pass with a drifting smoke texture: light is drawn sharp, then into a half-resolution buffer that is blurred once (`ctx.filter`, or downscaled copies where the browser does not blur, as in Safari). `softLayer` gives the 2D views the same single blur (downscaled copies in Safari); a cone's silhouette in the air uses every other rim point. |
| `models.js` | Model recognition and drawings (2D canvas and SVG illustrations), and the Showtec Shark Beam FX One DMX table (zoom, Beam lens effects, strobe, colour macros). |
| `simulate.js` | Cue simulation from patterns and palettes, and mover aiming at the dance floor. |
| `rehearsal.js`, `rehearsal-panel.js` | Browser-local waveform analysis, track clock, section markers and offline cue snapshots. Rehearsal reads the Maestro show catalogue through GET requests and uses the same 3D renderer as the stage. |
| `track-design.js`, `track-design-panel.js` | Section proposals from quarter-second envelopes, cue design, reversible audition, portable JSON import and export. |
| `coverage.js` | Samples the active recording section with the same simulation, photometry and central ray as the 3D view. |
| `beatgrid.js`, `capture.js` | Adaptive beatgrid and zoom window, local recording controls and read-only Art-Net replay with patch matching. |
| `maestro.js` | Playback polling, zones panel, transport, Maestro lamp. |
| `cues.js` | Show workspace: cue list, cue editor, palette picker, Preview and Save. |
| `editor.js`, `modes.js` | Layout editor, placement list, DMX modes for local layouts. |
| `ui.js` | Replaces native dropdown pop-ups with a HUD list (mouse and keyboard; touch keeps the native picker). |
| `state.js` | Shared state, `api()`, the confirm dialog and slider fill. |
| `showlink.js` | Show selection and Lexicon assignment. |

Track design files use `format: "lightstage-track-show"` and `version: 1`. The `recording` object contains the file name, SHA-256 of the original bytes and decoded duration in milliseconds. The `plan` is the versioned rehearsal timeline. Each marker stores its absolute time in milliseconds and a reference to a cue snapshot including show ID, cue ID, zone parameters and palettes. A matching audio hash and valid snapshots are required on import. Times stay attached to the same mix when an audio file is renamed. User-authored Maestro cues remain usable offline as snapshots. Hardware show exports use Maestro’s separate SHOW format.

New files under `web/` must be added to `ASSETS` in `viewer.py`; the server serves nothing else.

The browser stores visual layout drafts by Maestro Stage ID under `lightstage/stage/<id>`. Standalone layouts use `lightstage/layout/<hash>`. Maestro remains the source for fixture modes, channel order, patch and groups. Importing a reviewed JSON profile in Maestro adds it to the library. Lightstage sees it as a fixture once it is placed in the active Stage’s patch.

## Tests

```sh
python3 -m unittest -v        # Art-Net decoding, cue merging and validation, backups, palettes, Stage outputs
node test_geometry.mjs        # layout and beam geometry
node test_stagelink.mjs       # Stage merge, simulation, mover aiming, snapping
node --test test_*.mjs        # all frontend tests, including waveform, beat grid and cue markers
```
