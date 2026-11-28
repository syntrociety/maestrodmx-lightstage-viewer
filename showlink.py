"""Maestro show selection and Lexicon track assignments."""
import json
import os
import re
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


class Maestro:
    def __init__(self, endpoint):
        self.endpoint = endpoint
        self.lock = Lock()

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
