"""Maestro show selection and Lexicon track assignments."""
import json
import os
import re
import time
from contextlib import contextmanager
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
ZONE_FIELDS = {"patternId", "paletteId", "brightness", "motion", "motionSpeed", "intensity",
               "background", "speed", "energy", "variance", "decay", "shape", "audioReactivity",
               "blackout", "blackoutOnSilence", "allowBlackout", "allowBlinder", "allowStrobe",
               "allowFog", "allowEffect"}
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
        if key == "duration" and (not isinstance(value, (int, float)) or not (value == -1 or 0 < value <= 86400)):
            raise IntegrationError("Duration must be Infinite or a positive number of seconds.")
        if key == "transition":
            if not isinstance(value, dict):
                raise IntegrationError("The transition is invalid.")
            transition = dict(cue.get("transition") or {})
            for part in ("inDuration", "outDuration"):
                if part in value:
                    if not isinstance(value[part], (int, float)) or not 0 <= value[part] <= 600:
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
    stored = {p.get("zone"): p for p in cue.get("params", [])}
    for entry in zones:
        if not isinstance(entry, dict) or entry.get("zone") not in stored:
            raise IntegrationError("A zone in this change is not part of the cue.")
        target = stored[entry["zone"]]
        for key in ZONE_FIELDS & entry.keys():
            value = entry[key]
            if isinstance(value, bool) or isinstance(value, str):
                target[key] = value
            elif isinstance(value, (int, float)) and 0 <= value <= 1:
                target[key] = value
            elif value is None and key == "paletteId":
                target.pop(key, None)
            else:
                raise IntegrationError(f"Invalid value for {key}.")
    return cue


class Maestro:
    def __init__(self, endpoint, backup_dir=None):
        self.endpoint = endpoint
        self.lock = Lock()
        self.cache = {}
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
            if "error" in reply:
                raise IntegrationError("Maestro rejected the MCP request.")
            return reply.get("result", {})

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
                return json.loads(content[0]["text"])
            except ValueError:
                # Some successful Maestro commands return a short status string.
                return {}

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

    def stage(self):
        """Fixtures, patch and fixture groups of the active Stage, expanded per physical unit."""
        if not self.endpoint:
            return {"configured": False}
        with self.session() as call:
            stage = call("get_active_stage")
        groups = [{"id": g["id"], "name": g["name"], "zone": g.get("zone"),
                   "enabled": g.get("enabled", True)} for g in stage.get("fixtureGroup", [])]
        fixtures = []
        for f in stage.get("fixture", []):
            attributes = []
            for a in f.get("attribute", []):
                entry = {"name": str(a.get("name", "")), "type": str(a.get("type", ""))}
                if a.get("colorWheelSetting"):
                    entry["colorWheelSetting"] = a["colorWheelSetting"]
                attributes.append(entry)
            if not attributes:
                continue
            fixtures.append({
                "id": f["id"], "name": f["name"], "group": f.get("fixtureGroupId"),
                "enabled": bool(f.get("enabled", True)) and f.get("port") is not None,
                "address": int(f.get("index", 0)) + 1, "count": max(1, int(f.get("fixtureCount", 1))),
                "port": f.get("port"), "attributes": attributes,
            })
        return {"configured": True, "id": stage.get("id"), "name": stage.get("name", "Stage"),
                "groups": groups, "fixtures": fixtures}

    def _show_context(self, call, show_identifier, refresh=False):
        """Cache the loaded show, zone names and palettes; they change far less often than playback."""
        cache = self.cache
        stale = monotonic() - cache.get("at", 0) > 20
        if refresh or stale or cache.get("showId") != show_identifier:
            show = call("get_show", show_id=show_identifier) if show_identifier else {}
            show = show.get("show", show)
            zones = call("get_zone_configs").get("zones", [])
            if refresh or stale or "palettes" not in cache:
                cache["palettes"] = call("get_color_palettes").get("palettes", [])
            cache.update(showId=show_identifier, show=show, at=monotonic(),
                         zones={z.get("zone"): z.get("name") or f"Zone {z.get('zone')}" for z in zones})
        return cache

    def palettes(self, show):
        """Every palette the show can use, with screen colours; groups resolve to their members."""
        entries = {}
        for p in self.cache.get("palettes", []) + (show.get("color") or {}).get("palettes", []):
            if p.get("paletteId"):
                entries[str(p["paletteId"])] = p
        resolved = {}
        for pid, p in entries.items():
            colours = [colour_hex(c) for c in p.get("colors", [])]
            if not colours and p.get("children"):
                for child in p["children"]:
                    member = entries.get(str(child.get("id")))
                    colours += [colour_hex(c) for c in (member or {}).get("colors", [])[:1]]
            resolved[pid] = {"id": pid, "name": p.get("name", pid), "colors": colours[:8],
                             "group": p.get("type") == "GROUP", "readOnly": bool(p.get("readOnly"))}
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
            "preview": bool(state.get("previewEnabled")), "zones": zones,
        }

    def transport(self, action, index=None):
        if action == "start":
            if not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < 98:
                raise IntegrationError("Choose a cue in the loaded show.")
            with self.lock, self.session() as call:
                call("show_start_cue", index=index)
        elif action in TRANSPORT:
            with self.lock, self.session() as call:
                call(TRANSPORT[action])
        else:
            raise IntegrationError("Unknown show command.")
        return self.playback()

    def show(self, identifier):
        identifier = show_id(identifier)
        with self.session() as call:
            context = self._show_context(call, identifier, refresh=True)
            if "patterns" not in self.cache:
                info = call("get_pattern_info")
                self.cache["patterns"] = [
                    {"id": p["id"], "name": p.get("name", p["id"]), "family": m.get("name", ""),
                     "description": p.get("description", ""),
                     "params": [{"param": x["param"], "name": x.get("name")} for x in p.get("params", [])],
                     "advanced": [{"param": x["param"], "name": x.get("name")} for x in p.get("advancedParams", [])]}
                    for m in info.get("manifests", []) for p in m.get("patterns", [])]
        show = context["show"]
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
        path = os.path.join(self.backup_dir, f"{stamp}-{name}-{identifier[:8]}.json")
        with open(path, "x", encoding="utf-8") as handle:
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
        return {"preview": True}

    def preview_end(self):
        with self.lock, self.session() as call:
            call("show_preview_end")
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
        self.cache.pop("at", None)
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
        return {k: track.get(k) for k in ("id", "title", "artist", "albumTitle", "location")}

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
