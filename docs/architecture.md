# Architecture

Lightstage Viewer is a Python standard-library server with a plain ES-module frontend. There is no build step and no dependency.

```
Browser (web/)  ──HTTP 127.0.0.1──▶  viewer.py  ──MCP (JSON-RPC over HTTP)──▶  MaestroDMX
      ▲                                  │  └────Lexicon Local API──────────▶  Lexicon
      └──────── /frame (DMX slots) ◀─────┴── UDP 6454 ◀── Art-Net from Maestro
```

## Server

| File | Role |
| --- | --- |
| `viewer.py` | HTTP server bound to 127.0.0.1, Art-Net receiver on UDP 6454, static assets, API routing. |
| `showlink.py` | `Maestro` (MCP client: Stage, playback, transport, cue preview and save) and `Lexicon` (track search and tagging). |
| `tools/demo_maestro.py` | A fictional Maestro for demos, screenshots and development. |

### API

All `/api/*` routes answer only requests addressed to `127.0.0.1:<port>` or `localhost:<port>`. Cross-site requests are refused through `Sec-Fetch-Site`. POST routes also require the page's own `Origin` and the header `X-Lightstage-Action: 1`, and accept JSON bodies up to 32 KB.

| Route | Method | Purpose |
| --- | --- | --- |
| `/frame?stream=` | GET | Latest Art-Net slots for a sender/universe. |
| `/rig.json` | GET | The layout passed with `--rig`. |
| `/api/stage` | GET | Active Maestro Stage: fixtures expanded per unit, groups and zones. |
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
| `app.js` | Render loop, panels, inspector, music player, popovers, context menu, startup and deep links. |
| `stagelink.js` | Merges the Maestro Stage into the local layout (by `maestroId`, then address, then name). |
| `layout.js` | Metric layout, 2D cameras (Front, Floor plan), structures, snapping and guides. |
| `scene3d.js` | 3D projection, beams with haze and floor pools, model housings. |
| `models.js` | Model recognition and drawings (2D canvas and SVG illustrations), and the Showtec Shark Beam FX One DMX table (zoom, Beam lens effects, strobe, colour macros). |
| `simulate.js` | Cue simulation from patterns and palettes, and mover aiming at the dance floor. |
| `maestro.js` | Playback polling, zones panel, transport, Maestro lamp. |
| `cues.js` | Show workspace: cue list, cue editor, palette picker, Preview and Save. |
| `editor.js`, `modes.js` | Layout editor, placement list, DMX modes for local layouts. |
| `ui.js` | Replaces native dropdown pop-ups with a HUD list (mouse and keyboard; touch keeps the native picker). |
| `state.js` | Shared state, `api()`, the confirm dialog and slider fill. |
| `showlink.js` | Show selection and Lexicon assignment. |

New files under `web/` must be added to `ASSETS` in `viewer.py`; the server serves nothing else.

The layout is stored per browser in `localStorage` (key `lightstage/layout/<hash>`). Positions are keyed by Maestro fixture id, with address and name as fallbacks.

## Tests

```sh
python3 -m unittest -v        # Art-Net decoding, cue merging and validation, backups, palettes, Stage outputs
node test_geometry.mjs        # layout and beam geometry
node test_stagelink.mjs       # Stage merge, simulation, mover aiming, snapping
```
