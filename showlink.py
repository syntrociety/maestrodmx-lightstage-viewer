"""Maestro show selection and Lexicon track assignments."""
import json
import os
import re
import time
from contextlib import contextmanager
from pathlib import Path
from threading import Lock
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener
from uuid import UUID


class IntegrationError(Exception):
    pass


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = build_opener(ProxyHandler({}), NoRedirect())
LIGHT_MARKER = re.compile(r"\[licht:[a-z0-9][a-z0-9_-]{0,31}\]")


def request(url, method="GET", data=None, headers=None, timeout=5):
    headers = dict(headers or {})
    if data is not None:
        headers["Content-Type"] = "application/json"
    body = json.dumps(data).encode() if data is not None else None
    with opener.open(Request(url, data=body, headers=headers, method=method), timeout=timeout) as res:
        raw = res.read(4_000_001)
        if len(raw) > 4_000_000:
            raise IntegrationError("The integration returned too much data.")
        return (json.loads(raw) if raw else {}), res.headers


def show_id(value):
    try:
        return str(UUID(value))
    except (ValueError, TypeError, AttributeError):
        raise IntegrationError("Choose a valid Maestro show.") from None


def colour_hex(colour):
    """Approximate a Maestro palette colour (0–1 channels) as a screen colour."""
    def part(key):
        value = colour.get(key, 0)
        return value if isinstance(value, (int, float)) else 0
    white, amber = part("w") * 0.5, part("am") * 0.35
    rgb = (part("r") + white + amber, part("g") + white + amber * 0.55, part("b") + white)
    return "#" + "".join(f"{round(max(0, min(1, v)) * 255):02x}" for v in rgb)


CUE_FIELDS = {"name", "duration", "transition"}
NUMBER_FIELDS = {"brightness", "motion", "motionSpeed", "intensity", "background", "speed", "energy",
                 "variance", "decay"}
SWITCH_FIELDS = {"audioReactivity", "blackout", "blackoutOnSilence", "allowBlackout", "allowBlinder",
                 "allowStrobe", "allowFog", "allowEffect"}
SHAPES = {"FORWARD", "BACKWARD", "RADIAL", "RADIAL_REVERSE", "RANDOM", "MIRROR"}
ZONE_FIELDS = NUMBER_FIELDS | SWITCH_FIELDS | {"patternId", "paletteId", "shape"}
TRANSPORT = {"next": "show_next_cue", "previous": "show_previous_cue",
             "play": "show_play", "pause": "show_pause"}


def merged_cue(current, change):
    """Apply only known cue and zone fields to a copy of the stored cue."""
    if not isinstance(change, dict):
        raise IntegrationError("The cue change is invalid.")
    cue = json.loads(json.dumps(current))
    for key in CUE_FIELDS & change.keys():
        value = change[key]
        if key == "name" and (not isinstance(value, str) or not 1 <= len(value.strip()) <= 256):
            raise IntegrationError("Enter a cue name.")
        if key == "duration" and (isinstance(value, bool) or not isinstance(value, (int, float))
                                  or not (value == -1 or 0 < value <= 86400)):
            raise IntegrationError("Duration must be Infinite or a positive number of seconds.")
        if key == "transition":
            if not isinstance(value, dict):
                raise IntegrationError("The transition is invalid.")
            transition = dict(cue.get("transition") or {})
            for part in ("inDuration", "outDuration"):
                if part in value:
                    if (isinstance(value[part], bool) or not isinstance(value[part], (int, float))
                            or not 0 <= value[part] <= 600):
                        raise IntegrationError("In and Out Duration must be 0–600 seconds.")
                    transition[part] = value[part]
            if "type" in value:
                if value["type"] not in ("TRANSITION_TYPE_FADE", "TRANSITION_TYPE_CROSSFADE"):
                    raise IntegrationError("Choose Fade or Crossfade.")
                transition["type"] = value["type"]
            value = transition
        cue[key] = value.strip() if isinstance(value, str) else value
    zones = change.get("params", [])
    if not isinstance(zones, list):
        raise IntegrationError("The zone settings are invalid.")
    stored = {p.get("zone"): p for p in cue.get("params", []) if isinstance(p, dict)}
    for entry in zones:
        if not isinstance(entry, dict) or entry.get("zone") not in stored:
            raise IntegrationError("A zone in this change is not part of the cue.")
        target = stored[entry["zone"]]
        for key in ZONE_FIELDS & entry.keys():
            value = entry[key]
            if key in NUMBER_FIELDS:
                valid = isinstance(value, (int, float)) and not isinstance(value, bool) and 0 <= value <= 1
            elif key in SWITCH_FIELDS:
                valid = isinstance(value, bool)
            elif key == "shape":
                valid = value in SHAPES
            elif key == "paletteId" and value is None:
                target.pop(key, None)
                continue
            else:
                valid = isinstance(value, str) and 1 <= len(value) <= 80 and value.isprintable()
            if not valid:
                raise IntegrationError(f"Invalid value for {key}.")
            target[key] = value
    return cue


class Maestro:
    def __init__(self, endpoint, backup_dir=None):
        self.endpoint = endpoint
        self.lock = Lock()
        self.cache_lock = Lock()
        self.cache = {"shows": {}}
        self.backup_dir = backup_dir
        self.backups = {}

    @contextmanager
    def session(self):
        if not self.endpoint:
            raise IntegrationError("Start the viewer with --maestro and the MCP address.")
        headers = {"Accept": "application/json, text/event-stream"}
        counter = 0

        def send(method, params, notify=False):
            nonlocal counter
            counter += 1
            payload = {"jsonrpc": "2.0", "method": method, "params": params}
            if not notify:
                payload["id"] = counter
            try:
                reply, response_headers = request(self.endpoint, "POST", payload, headers)
            except (OSError, ValueError):
                raise IntegrationError("Could not reach Maestro MCP. Check the address and whether MCP is enabled.") from None
            session_id = response_headers.get("Mcp-Session-Id")
            if session_id:
                headers["Mcp-Session-Id"] = session_id
            if not isinstance(reply, dict) or "error" in reply:
                raise IntegrationError("Maestro rejected the MCP request.")
            result = reply.get("result", {})
            if not isinstance(result, dict):
                raise IntegrationError("Maestro sent an unexpected reply.")
            return result

        version = "2025-03-26"
        init = send("initialize", {
            "protocolVersion": version, "capabilities": {},
            "clientInfo": {"name": "Lightstage Viewer", "version": "1"},
        })
        headers["MCP-Protocol-Version"] = init.get("protocolVersion", version)
        send("notifications/initialized", {}, notify=True)

        def call(name, **arguments):
            result = send("tools/call", {"name": name, "arguments": arguments})
            content = result.get("content", [])
            if result.get("isError") or not content:
                raise IntegrationError(f"Maestro could not run {name}.")
            try:
                value = json.loads(content[0]["text"])
            except ValueError:
                # Some successful Maestro commands return a short status string.
                return {}
            if not isinstance(value, dict):
                raise IntegrationError(f"Maestro sent an unexpected reply to {name}.")
            return value

        try:
            yield call
        finally:
            if "Mcp-Session-Id" in headers:
                try:
                    request(self.endpoint, "DELETE", headers=headers, timeout=1)
                except (OSError, ValueError):
                    pass

    def shows(self):
        with self.session() as call:
            result = call("get_show_list")
        return {
            "shows": [{"id": s["id"], "name": s["name"]} for s in result["show"]],
            "selected": result.get("selected"),
        }

    def activate(self, identifier):
        identifier = show_id(identifier)
        with self.lock, self.session() as call:
            call("show_load", show_id=identifier)
            selected = call("get_selected_show")
            if selected.get("id") != identifier:
                raise IntegrationError("Maestro did not confirm the selected show.")
            if not selected.get("cues"):
                return {"id": identifier, "name": selected["name"], "playing": False}
            call("show_play")
            until = monotonic() + 3
            while True:
                state = call("get_playback_state")
                if (state.get("status") == "PATTERN_STATUS_PLAYING"
                        and state.get("mode") == "PATTERN_MODE_SHOW"
                        and state.get("showId") in ("", None, identifier)
                        and state.get("playIndex", -1) >= 0):
                    return {"id": identifier, "name": selected["name"], "playing": True}
                if monotonic() >= until:
                    raise IntegrationError("The show is loaded. Maestro has yet to confirm playback.")
                sleep(0.2)

    def stage_modes(self, call, fixtures):
        ids = {f.get("fixtureProfileModeId") for f in fixtures} - {None, ""}
        if not ids:
            return {}
        now = monotonic()
        with self.cache_lock:
            checked, modes = self.cache.get("fixture_modes", (float("-inf"), {}))
        # A newly patched mode should appear soon even if it was just added to the library.
        if now - checked < (60 if ids <= modes.keys() else 8):
            return modes
        try:
            library = call("get_fixture_profiles")
        except IntegrationError:
            return modes  # the Stage still supplies the authoritative channel order
        modes = {
            mode["id"]: {"modeName": mode["name"], "profileName": profile.get("name"),
                         "profileCategory": profile.get("category")}
            for collection in ("system", "user")
            for profile in library.get(collection, {}).get("fixtureProfile", [])
            for mode in profile.get("mode", [])
            if mode.get("id") and mode.get("name")
        }
        with self.cache_lock:
            self.cache["fixture_modes"] = (now, modes)
        return modes

    def stage(self):
        """Fixtures, patch and fixture groups of the active Stage, expanded per physical unit."""
        if not self.endpoint:
            return {"configured": False}
        with self.session() as call:
            stage = call("get_active_stage")
            stage_fixtures = stage.get("fixture", [])
            modes = self.stage_modes(call, stage_fixtures)
            try:
                drivers = call("get_frame_drivers").get("frameDrivers", [])
            except IntegrationError:
                drivers = []  # older firmware can still supply layouts for Simulation
        outputs = {driver["id"]: driver for driver in drivers if driver.get("id")}
        groups = [{"id": g["id"], "name": g["name"], "zone": g.get("zone"),
                   "enabled": g.get("enabled", True)} for g in stage.get("fixtureGroup", [])]
        fixtures = []
        for f in stage_fixtures:
            attributes = []
            for a in f.get("attribute", []):
                entry = {"name": str(a.get("name", "")), "type": str(a.get("type", ""))}
                # Values Maestro holds fixed, and the share of pan/tilt travel it may use.
                static = (a.get("staticValue") or {}).get("value") if isinstance(a.get("staticValue"), dict) else None
                if isinstance(static, (int, float)) and not isinstance(static, bool) and 0 <= static <= 255:
                    entry["static"] = int(static)
                limits = a.get("range") if isinstance(a.get("range"), dict) else None
                if limits and all(isinstance(limits.get(k), (int, float)) for k in ("lowValue", "highValue")):
                    low, high = sorted((max(0.0, min(1.0, limits["lowValue"])), max(0.0, min(1.0, limits["highValue"]))))
                    entry["range"] = [low, high]
                if a.get("colorWheelSetting"):
                    entry["colorWheelSetting"] = a["colorWheelSetting"]
                attributes.append(entry)
            if not attributes:
                continue
            driver = outputs.get(f.get("framedriverId"), {})
            port = f.get("port")
            artnet = driver.get("type") == "ARTNET"
            driver_ports = driver.get("ports") or []
            universe = port if (artnet and type(port) is int and 0 <= port < 32768
                                and (not driver_ports or any(p.get("id") == port for p in driver_ports))) else None
            fixtures.append({
                "id": f["id"], "name": f["name"], "group": f.get("fixtureGroupId"),
                "enabled": bool(f.get("enabled", True)) and bool(f.get("framedriverId"))
                           and driver.get("enabled", True) and (not artnet or universe is not None),
                **modes.get(f.get("fixtureProfileModeId"), {"modeName": None}),
                "profileModeId": f.get("fixtureProfileModeId"),
                "address": int(f.get("index", 0)) + 1, "count": max(1, min(512, int(f.get("fixtureCount", 1)))),
                "port": port, "output": f.get("framedriverId"), "universe": universe,
                "attributes": attributes,
            })
        return {"configured": True, "id": stage.get("id"), "name": stage.get("name", "Stage"),
                "groups": groups, "fixtures": fixtures}

    def _show_context(self, call, show_identifier, refresh=False):
        """Shows, zone names and palettes change far less often than playback, so they are cached.
        Returns a private snapshot: playback polling and the cue editor run on different threads."""
        now = monotonic()
        with self.cache_lock:
            entry = self.cache["shows"].get(show_identifier)
            common_stale = now - self.cache.get("at", 0) > 20
            show_stale = entry is None or now - entry[1] > 20
        if show_identifier and (refresh or show_stale):
            fetched = call("get_show", show_id=show_identifier)
            entry = (fetched.get("show", fetched), now)
        if refresh or common_stale or "zones" not in self.cache:
            zones = call("get_zone_configs").get("zones", [])
            palettes = call("get_color_palettes").get("palettes", [])
            with self.cache_lock:
                self.cache.update(at=now, palettes=palettes,
                                  zones={z.get("zone"): z.get("name") or f"Zone {z.get('zone')}" for z in zones})
        with self.cache_lock:
            if show_identifier and entry:
                self.cache["shows"][show_identifier] = entry
            return {"show": entry[0] if show_identifier and entry else {},
                    "zones": dict(self.cache.get("zones", {})),
                    "palettes": list(self.cache.get("palettes", []))}

    def palettes(self, show):
        """Every palette the show can use, with screen colours; groups resolve to their members."""
        entries = {}
        with self.cache_lock:
            shared = list(self.cache.get("palettes", []))
        for p in shared + (show.get("color") or {}).get("palettes", []):
            if p.get("paletteId"):
                entries[str(p["paletteId"])] = p
        def own(p):
            # Preserve emitters for the simulator; a HEX swatch alone flattens them into RGB.
            colours = []
            for colour in p.get("colors", []):
                if isinstance(colour, dict):
                    colours.append({k: max(0.0, min(1.0, colour[k])) for k in ("r", "g", "b", "w", "am", "u")
                                    if type(colour.get(k)) in (int, float)})
            for value in p.get("hexColors", []):
                try:
                    packed = int(value)
                except (TypeError, ValueError):
                    continue
                colours.append({k: ((packed >> shift) & 255) / 255
                                for k, shift in (("r", 16), ("g", 8), ("b", 0))})
            return colours

        resolved = {}
        for pid, p in entries.items():
            channels = own(p)
            if not channels:
                for child in p.get("children", []):
                    member = entries.get(str(child.get("id")))
                    channels += own(member or {})[:2]
            unique = {tuple(colour.items()): colour for colour in channels}
            channels = list(unique.values())[:8]
            resolved[pid] = {"id": pid, "name": p.get("name", pid),
                             "colors": list(dict.fromkeys(colour_hex(c) for c in channels)),
                             "colorChannels": channels, "group": p.get("type") == "GROUP",
                             "readOnly": bool(p.get("readOnly"))}
        return resolved

    def playback(self):
        if not self.endpoint:
            return {"configured": False}
        with self.session() as call:
            state = call("get_playback_state")
            context = self._show_context(call, state.get("showId") or "")
        show = context.get("show") or {}
        palettes = self.palettes(show)
        cue = state.get("currentCue") or {}
        params = state.get("params") or cue.get("params") or []
        with self.cache_lock:
            previous_preview = self.cache.get("preview_cue")
        preview_name = None
        if state.get("previewEnabled") and previous_preview:
            sid, name, expected = previous_preview
            if sid == state.get("showId") and state.get("params") == expected:
                preview_name = name
        zones = []
        for p in sorted(params, key=lambda p: p.get("zone", 0)):
            palette = palettes.get(str(p.get("paletteId")))
            zones.append({
                "zone": p.get("zone"), "name": context["zones"].get(p.get("zone"), f"Zone {p.get('zone')}"),
                "pattern": p.get("patternId", ""), "brightness": p.get("brightness", 0),
                "palette": palette, "params": p,
            })
        status = str(state.get("status", "")).replace("PATTERN_STATUS_", "").title()
        mode = str(state.get("mode", "")).replace("PATTERN_MODE_", "").title()
        return {
            "configured": True, "status": status, "mode": mode,
            "show": {"id": show.get("id"), "name": show.get("name"), "cueCount": len(show.get("cues", []))},
            "cue": {"index": state.get("playIndex", -1), "name": cue.get("name", ""), "id": cue.get("id")},
            "preview": bool(state.get("previewEnabled")), "previewName": preview_name, "zones": zones,
        }

    def transport(self, action, index=None, identifier=None, cue_id=None):
        if action != "start" and action not in TRANSPORT:
            raise IntegrationError("Unknown show command.")
        if action == "start":
            identifier = show_id(identifier)
        with self.lock, self.session() as call:
            state = call("get_playback_state")
            if state.get("previewEnabled"):
                raise IntegrationError("Stop Preview on Maestro before using show transport.")
            if action == "start":
                if state.get("showId") != identifier:
                    raise IntegrationError("Load this show on Maestro first.")
                _, index, _ = self.stored_cue(call, identifier, cue_id)
                call("show_start_cue", index=index)
            else:
                call(TRANSPORT[action])
        return self.playback()

    def show(self, identifier):
        identifier = show_id(identifier)
        with self.session() as call:
            context = self._show_context(call, identifier, refresh=True)
            if "patterns" not in self.cache:
                info = call("get_pattern_info")
                patterns = [
                    {"id": p["id"], "name": p.get("name", p["id"]), "family": m.get("name", ""),
                     "description": p.get("description", ""),
                     "params": [{"param": x["param"], "name": x.get("name")} for x in p.get("params", [])],
                     "advanced": [{"param": x["param"], "name": x.get("name")} for x in p.get("advancedParams", [])]}
                    for m in info.get("manifests", []) for p in m.get("patterns", [])]
                with self.cache_lock:
                    self.cache["patterns"] = patterns
        show = context["show"] if isinstance(context["show"], dict) else {}
        if show.get("id") != identifier:
            raise IntegrationError("This show is no longer on Maestro.")
        return {"show": {k: show.get(k) for k in ("id", "name", "description", "cues")},
                "zones": context["zones"], "palettes": list(self.palettes(show).values()),
                "patterns": self.cache["patterns"]}

    def backup(self, call, identifier):
        """Download Show once per show and session before the first save."""
        if identifier in self.backups:
            return self.backups[identifier]
        if not self.backup_dir:
            raise IntegrationError("No backup folder is configured.")
        exported = call("export_show", show_id=identifier)
        if not exported.get("show"):
            raise IntegrationError("Maestro did not return a show backup. Nothing was saved.")
        name = re.sub(r"[^A-Za-z0-9_-]+", "-", exported["show"].get("name", "show")).strip("-")[:60] or "show"
        os.makedirs(self.backup_dir, mode=0o700, exist_ok=True)
        stamp = time.strftime("%Y%m%d-%H%M%S")
        path = os.path.join(self.backup_dir, f"{stamp}-{name}-{identifier}.json")
        for n in range(2, 100):
            if not os.path.exists(path):
                break
            path = os.path.join(self.backup_dir, f"{stamp}-{name}-{identifier}-{n}.json")
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            json.dump(exported, handle, indent=1)
        self.backups[identifier] = path
        return path

    def stored_cue(self, call, identifier, cue_id):
        show = call("get_show", show_id=identifier)
        show = show.get("show", show)
        cues = show.get("cues", [])
        for index, cue in enumerate(cues):
            if cue.get("id") == cue_id:
                return show, index, cue
        raise IntegrationError("This cue is no longer in the show.")

    def preview(self, identifier, cue_id, change):
        identifier = show_id(identifier)
        with self.lock, self.session() as call:
            state = call("get_playback_state")
            if state.get("showId") != identifier:
                raise IntegrationError("Load this show on Maestro to preview its cues.")
            _, _, stored = self.stored_cue(call, identifier, cue_id)
            cue = merged_cue(stored, change)
            call("show_preview_cue", cue_json=json.dumps(cue))
            with self.cache_lock:
                self.cache["preview_cue"] = (identifier, cue.get("name"), cue.get("params"))
        return {"preview": True, "previewName": cue.get("name")}

    def preview_end(self):
        with self.lock, self.session() as call:
            call("show_preview_end")
            deadline = monotonic() + 2
            while call("get_playback_state").get("previewEnabled", False) is not False:
                if monotonic() >= deadline:
                    raise IntegrationError("Maestro still reports an active preview.")
                sleep(0.15)
            with self.cache_lock:
                self.cache.pop("preview_cue", None)
        return {"preview": False}

    def save_cue(self, identifier, cue_id, change, as_new=False):
        identifier = show_id(identifier)
        with self.lock, self.session() as call:
            _, index, stored = self.stored_cue(call, identifier, cue_id)
            cue = merged_cue(stored, change)
            path = self.backup(call, identifier)
            if as_new:
                cue.pop("id", None)
                call("add_cue", show_id=identifier, cue_json=json.dumps(cue), index=index + 1)
            else:
                call("update_cue", show_id=identifier, cue_json=json.dumps(cue))
            _, _, saved = self.stored_cue(call, identifier, cue_id) if not as_new else (None, None, cue)
        with self.cache_lock:
            self.cache["shows"].pop(identifier, None)
        return {"backup": path, "cue": saved}


def with_marker(comment, marker):
    if LIGHT_MARKER.search(comment):
        pieces = LIGHT_MARKER.split(comment)
        return pieces[0] + marker + "".join(pieces[1:])
    return comment + (" " if comment and not comment[-1].isspace() else "") + marker


class Lexicon:
    category = "MaestroDMX"
    app = "Lightstage Viewer"

    def __init__(self, port, token_file):
        self.url = f"http://127.0.0.1:{port}/v1"
        self.token_file = token_file
        self.lock = Lock()
        self.token = os.environ.get("LIGHTSTAGE_LEXICON_TOKEN", "")
        if not self.token:
            try:
                self.token = token_file.read_text().strip()
            except FileNotFoundError:
                pass

    def api(self, path, method="GET", data=None, params=None, timeout=5):
        headers = {"X-Lexicon-App": self.app}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        elif path != "/auth/pair":
            raise IntegrationError("Select Connect Lexicon first.")
        url = self.url + path + ("?" + urlencode(params) if params else "")
        try:
            return request(url, method, data, headers, timeout)[0]
        except HTTPError as exc:
            if exc.code in (401, 403, 409):
                raise IntegrationError("Lexicon requires approval. Check Local API and connect Lightstage Viewer.") from None
            if exc.code == 404 and path == "/auth/pair":
                raise IntegrationError("Pairing requires Lexicon 1.12 or later.") from None
            raise IntegrationError(f"Lexicon rejected the request (HTTP {exc.code}).") from None
        except (URLError, TimeoutError):
            raise IntegrationError("Open Lexicon and check that Local API is running on the configured port.") from None

    def pair(self):
        with self.lock:
            if self.token:
                self.api("/tracks/selected")
                return
            token = self.api("/auth/pair", "POST", {"name": self.app}, timeout=125)["data"]["token"]
            self.token = token
            try:
                self.token_file.parent.mkdir(parents=True, exist_ok=True)
                with os.fdopen(
                    os.open(self.token_file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w"
                ) as handle:
                    handle.write(token + "\n")
            except OSError:
                raise IntegrationError("Lexicon is connected for this session. The token could not be saved.") from None

    @staticmethod
    def track_summary(track):
        summary = {k: track.get(k) for k in ("id", "title", "artist", "albumTitle")}
        location = track.get("location")
        if isinstance(location, str):
            summary["filename"] = re.split(r"[/\\]", location)[-1]
        return summary

    # Audio a browser can play, by file extension.
    AUDIO = {".mp3", ".wav", ".wave", ".flac", ".aif", ".aiff", ".m4a", ".aac", ".ogg", ".opus"}
    PLAYLIST_LIMIT = 500

    def playlists(self, preferred=""):
        """Lexicon's playlists and smartlists (not folders) with their folder path, for the Rehearse
        picker. `default` is the one named `preferred` (the --lexicon-playlist option), if any."""
        found = []

        def walk(nodes, trail):
            for node in nodes if isinstance(nodes, list) else [nodes]:
                if not isinstance(node, dict):
                    continue
                name = str(node.get("name") or "")
                kind = str(node.get("type"))
                if kind in ("2", "3") and isinstance(node.get("id"), int):
                    found.append({"id": node["id"], "name": name, "path": " / ".join(trail + [name]),
                                  "smart": kind == "3"})
                # The top folder is Lexicon's ROOT; it is left out of the paths.
                walk(node.get("playlists") or [], trail if not trail and name == "ROOT" else trail + [name])

        walk(self.api("/playlists")["data"]["playlists"], [])
        wanted = preferred.strip().casefold()
        default = next((p["id"] for p in found if wanted and p["name"].casefold() == wanted), None)
        return {"playlists": found, "preferred": preferred, "default": default}

    def _playlist(self, playlist_id):
        data = self.api("/playlist", params={"id": playlist_id})["data"]
        playlist = data.get("playlist", data) if isinstance(data, dict) else {}
        ids = [i for i in playlist.get("trackIds") or [] if isinstance(i, int) and not isinstance(i, bool)]
        return playlist, ids

    def _audio_path(self, track):
        location = track.get("location")
        if not isinstance(location, str) or not location:
            return None
        path = Path(location)
        return path if path.suffix.lower() in self.AUDIO and path.is_file() else None

    def playlist_tracks(self, playlist_id):
        """The tracks of one playlist, in its order, and whether each audio file is on this computer."""
        playlist, ids = self._playlist(playlist_id)
        tracks, missing = [], set()
        for track_id in ids[: self.PLAYLIST_LIMIT]:
            t = self.track(track_id)
            available = self._audio_path(t) is not None
            # Files on a drive that is not connected: name the drive, so the picker can say so.
            parts = Path(t["location"]).parts if isinstance(t.get("location"), str) else ()
            if not available and len(parts) > 2 and parts[1] == "Volumes" and not Path("/Volumes", parts[2]).exists():
                missing.add(parts[2])
            tracks.append({**self.track_summary(t), "bpm": t.get("bpm"), "duration": t.get("duration"),
                           "available": available})
        return {"id": playlist.get("id", playlist_id), "name": playlist.get("name", ""), "tracks": tracks,
                "total": len(ids), "missingDrives": sorted(missing)}

    def playlist_audio(self, playlist_id, track_id):
        """The audio file of a track, only when the track is in that playlist: the viewer never serves
        another file from disk."""
        _, ids = self._playlist(playlist_id)
        if track_id not in ids[: self.PLAYLIST_LIMIT]:
            raise IntegrationError("This track is not in the chosen Lexicon playlist.")
        path = self._audio_path(self.track(track_id))
        if path is None:
            raise IntegrationError("Lexicon's audio file for this track is not on this computer.")
        return path

    # Lexicon's own player, for Rehearse: the music plays in Lexicon and the viewer follows it.
    PLAYER = {"load": "MusicPlayer_Load", "play": "MusicPlayer_Play", "pause": "MusicPlayer_Pause",
              "seek": "MusicPlayer_Seek"}

    def player(self, command, track_id=None, seconds=None):
        """Load, play, pause or seek Lexicon's player. Lexicon answers at once and gives no completion
        signal; the viewer reads the result back through playing()."""
        action = self.PLAYER.get(command)
        if action is None:
            raise IntegrationError("Unknown player command.")
        parameters = {}
        if command == "load":
            if type(track_id) is not int or track_id < 1:
                raise IntegrationError("Choose a Lexicon track.")
            parameters["id"] = track_id
        if command == "seek":
            if type(seconds) not in (int, float) or not 0 <= seconds <= 86400:
                raise IntegrationError("Choose a position in the track.")
            parameters["seconds"] = float(seconds)
        self.api("/control", "POST", {"action": action, **({"parameters": parameters} if parameters else {})})
        return {}

    def playing(self):
        """What Lexicon's player holds and where it is, without the full track record."""
        data = self.api("/playing")["data"]
        track = data.get("track") if isinstance(data.get("track"), dict) else None
        number = lambda v: float(v) if type(v) in (int, float) else None
        return {"trackId": track.get("id") if track else None,
                "currentTime": number(data.get("currentTime")) if track else None,
                "duration": number(track.get("duration")) if track else None}

    def search(self, title):
        tracks = self.api("/search/tracks", params={"filter[title]": title, "limit": 25})
        return [self.track_summary(t) for t in tracks["data"]["tracks"]]

    def selected(self):
        ids = self.api("/tracks/selected")["data"]["ids"]
        if len(ids) != 1:
            raise IntegrationError("Select exactly one track in Lexicon.")
        return self.track_summary(self.track(ids[0]))

    def status(self):
        if not self.token:
            return {"connected": False}
        self.api("/tracks/selected")
        return {"connected": True}

    def track(self, track_id):
        return self.api("/track", params={"id": track_id})["data"]["track"]

    def preparation(self, track_id=None):
        if track_id is None:
            ids = self.api("/tracks/selected")["data"]["ids"]
            if len(ids) != 1:
                raise IntegrationError("Select the matching track in Lexicon, then try again.")
            track_id = ids[0]
        t = self.track(track_id)
        return {
            **self.track_summary(t), "duration": t["duration"], "sizeBytes": t.get("sizeBytes"),
            "incoming": bool(t.get("incoming")), "grid": [
                {"at": m["startTime"], "bpm": m["bpm"]} for m in t.get("tempomarkers", [])
            ], "hotCues": [
                {"slot": c["position"], "at": c["startTime"], "name": c.get("name") or "",
                 "color": c.get("color") or ""}
                for c in t.get("cuepoints", []) if str(c.get("type")) == "1"
            ],
        }

    def assign(self, track_id, identifier, label):
        marker = f"[licht:{UUID(identifier).hex}]"
        with self.lock:
            track = self.track(track_id)
            catalog = self.api("/tags")["data"]
            category = next((c for c in catalog["categories"] if c["label"] == self.category), None)
            if category is None:
                category = self.api("/tag-category", "POST", {"label": self.category})
            category_id = category["id"]
            show_tags = {t["label"]: t["id"] for t in catalog["tags"] if t["categoryId"] == category_id}
            tag_id = show_tags.get(label)
            if tag_id is None:
                tag_id = self.api("/tag", "POST", {"label": label, "categoryId": category_id})["id"]
            tags = [tag for tag in track.get("tags", []) if tag not in show_tags.values()]
            tags.append(tag_id)
            comment = with_marker(track.get("comment") or "", marker)
            result = self.api("/track", "PATCH", {"id": track_id, "edits": {"comment": comment, "tags": tags}})["data"]["track"]
            if result.get("id") != track_id or result.get("comment") != comment or set(result.get("tags", [])) != set(tags):
                raise IntegrationError("Lexicon did not confirm the full update. Check the track.")
        return {"marker": marker, "track": self.track_summary(result)}
