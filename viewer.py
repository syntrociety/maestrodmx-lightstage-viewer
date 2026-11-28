"""Local, receive-only ArtDmx monitor and stage preview. Python 3.9+."""
import argparse
import json
import socket
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from ipaddress import IPv4Address
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from fixture_manual import MAX_PDF_BYTES, extract_manual
from showlink import IntegrationError, Lexicon, Maestro, show_id

WEB = Path(__file__).resolve().parent / "web"
ASSETS = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/layout.js": ("layout.js", "text/javascript"), "/editor.js": ("editor.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"), "/example.json": ("example.json", "application/json"),
          "/favicon.svg": ("favicon.svg", "image/svg+xml"), "/favicon-32.png": ("favicon-32.png", "image/png"),
          # Safari ignores SVG tab icons and asks for /favicon.ico; a PNG body is accepted there.
          "/favicon.ico": ("favicon-32.png", "image/png"), "/apple-touch-icon.png": ("apple-touch-icon.png", "image/png")}


def decode(packet):
    if len(packet) < 20 or packet[:10] != b"Art-Net\0\x00\x50":
        return None
    if int.from_bytes(packet[10:12], "big") < 14 or packet[15] & 128:
        return None
    length = int.from_bytes(packet[16:18], "big")
    if not 2 <= length <= 512 or length % 2 or len(packet) != 18 + length:
        return None
    return int.from_bytes(packet[14:16], "little"), packet[12], packet[18:]


ASSETS.update({"/" + name: (name, "text/javascript") for name in ("fixture.js", "modes.js", "scene3d.js", "showlink.js",
                                                                      "stagelink.js", "simulate.js", "state.js",
                                                                      "maestro.js", "cues.js", "models.js", "ui.js")})

ASSETS.update({
    "/profiles": ("profiles.html", "text/html"),
    "/profiles.css": ("profiles.css", "text/css"),
    "/profiles.js": ("profiles.js", "text/javascript"),
    "/profile-export.js": ("profile-export.js", "text/javascript"),
    "/fixture-catalog.json": ("fixture-catalog.json", "application/json"),
})


class Receiver:
    def __init__(self, source=None):
        self.source = source
        self.streams = {}
        self.lock = threading.Lock()
        self.error = ""

    def accept(self, packet, sender):
        if self.source is not None and sender != self.source:
            return
        frame = decode(packet)
        if frame is None:
            return
        universe, sequence, data = frame
        key = f"{sender} / {universe}"
        now = time.monotonic()
        with self.lock:
            self.streams = {k: v for k, v in self.streams.items() if now-v[0] < 15}
            last = self.streams.get(key)
            if last and now-last[0] < 2 and last[1] and sequence:
                step = (sequence-last[1]) % 255
                if step == 0 or step > 127:
                    return
            if last or len(self.streams) < 64:
                self.streams[key] = (now, sequence, data, universe)

    def listen(self):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                udp.bind(("", 6454))
                while True:
                    packet, address = udp.recvfrom(65535)
                    self.accept(packet, address[0])
        except OSError as exc:
            self.error = f"UDP 6454 unavailable ({exc.strerror})."

    def snapshot(self, key):
        now = time.monotonic()
        with self.lock:
            active = sorted(k for k, v in self.streams.items() if now-v[0] < 15)
            key = key or (active[0] if len(active) == 1 else "")
            frame = self.streams.get(key)
            fresh = frame is not None and now-frame[0] <= 3
            return {"streams": active, "selected": key, "fresh": fresh,
                    "universe": frame[3] if fresh else None,
                    "slots": list(frame[2]) if fresh else [], "error": self.error}


class Handler(BaseHTTPRequestHandler):
    timeout = 15  # a client that stalls mid-request cannot hold a server thread forever

    def local_request(self):
        port = self.server.server_port
        hosts = self.headers.get_all("Host", [])
        return len(hosts) == 1 and hosts[0] in (f"127.0.0.1:{port}", f"localhost:{port}")

    def integration(self, action):
        try:
            result, status = action(), 200
        except IntegrationError as exc:
            result, status = {"error": str(exc)}, 422
        except Exception:  # odd replies from Maestro or Lexicon must not drop the connection
            result, status = {"error": "The integration returned an invalid response."}, 502
        self.respond(json.dumps(result).encode(), "application/json", status)

    def do_GET(self):
        url = urlparse(self.path)
        # Protect layouts, DMX frames, static pages and API responses at the same boundary.
        site = self.headers.get("Sec-Fetch-Site")
        if not self.local_request() or site not in (None, "same-origin", "none"):
            self.send_error(403)
            return
        if url.path == "/api/shows":
            return self.integration(self.server.maestro.shows)
        if url.path == "/api/stage":
            return self.integration(self.server.maestro.stage)
        if url.path == "/api/playback":
            return self.integration(self.server.maestro.playback)
        if url.path == "/api/show":
            identifier = parse_qs(url.query).get("id", [""])[0]
            return self.integration(lambda: self.server.maestro.show(identifier))
        if url.path == "/api/tracks":
            query = parse_qs(url.query).get("q", [""])[0].strip()
            if not 1 <= len(query) <= 200:
                self.send_error(400)
                return
            return self.integration(lambda: self.server.lexicon.search(query))
        if url.path == "/api/selected-track":
            return self.integration(self.server.lexicon.selected)
        if url.path == "/api/lexicon-status":
            return self.integration(self.server.lexicon.status)
        if url.path == "/frame":
            key = parse_qs(url.query).get("stream", [""])[0]
            body = json.dumps(self.server.receiver.snapshot(key)).encode()
            mime = "application/json"
        elif url.path == "/rig.json":
            body, mime = self.server.rig, "application/json"
        elif url.path in ASSETS:
            name, mime = ASSETS[url.path]
            body = (WEB / name).read_bytes()
        else:
            self.send_error(404)
            return
        self.respond(body, mime)

    def do_POST(self):
        host = self.headers.get("Host")
        if (not self.local_request() or self.headers.get("Origin") != f"http://{host}"
                or self.headers.get("X-Lightstage-Action") != "1"):
            self.send_error(403)
            return
        if self.path == "/api/fixture-manual":
            return self.fixture_manual()
        if self.path not in ("/api/pair", "/api/activate", "/api/assign", "/api/transport",
                             "/api/preview", "/api/preview-end", "/api/cue"):
            self.send_error(404)
            return
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 1 <= length <= 32768:
                raise ValueError()
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError()
        except ValueError:
            self.send_error(400)
            return
        if self.path == "/api/pair":
            return self.integration(self.server.lexicon.pair)
        maestro = self.server.maestro
        if self.path == "/api/activate":
            return self.integration(lambda: maestro.activate(body.get("showId")))
        if self.path == "/api/transport":
            return self.integration(lambda: maestro.transport(
                body.get("action"), body.get("index"), body.get("showId"), body.get("cueId")))
        if self.path == "/api/preview":
            return self.integration(lambda: maestro.preview(body.get("showId"), body.get("cueId"), body.get("change")))
        if self.path == "/api/preview-end":
            return self.integration(maestro.preview_end)
        if self.path == "/api/cue":
            return self.integration(lambda: maestro.save_cue(
                body.get("showId"), body.get("cueId"), body.get("change"), body.get("asNew") is True))
        track_id = body.get("trackId")
        if type(track_id) is not int or track_id < 1:
            self.send_error(400)
            return
        return self.integration(lambda: self.assign(track_id, body.get("showId")))

    def fixture_manual(self):
        if self.headers.get_content_type() != "application/pdf":
            self.send_error(415)
            return
        try:
            lengths = self.headers.get_all("Content-Length", [])
            if len(lengths) != 1:
                raise ValueError()
            length = int(lengths[0])
        except ValueError:
            self.send_error(400)
            return
        if not 5 <= length <= MAX_PDF_BYTES:
            self.send_error(413)
            return
        pdf = self.rfile.read(length)
        if len(pdf) != length:
            self.send_error(400)
            return
        return self.integration(lambda: extract_manual(pdf))

    def assign(self, track_id, identifier):
        identifier = show_id(identifier)
        shows = self.server.maestro.shows()["shows"]
        selected = next((s for s in shows if s["id"] == identifier), None)
        if selected is None:
            raise IntegrationError("This show is no longer on Maestro.")
        label = selected["name"]
        if sum(s["name"] == label for s in shows) > 1:
            label += f" ({identifier[-8:]})"
        return self.server.lexicon.assign(track_id, identifier, label)

    def respond(self, body, mime, status=200):
        self.send_response(status)
        self.send_header("Content-Type", mime if mime.startswith("image/png") else mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; media-src 'self' blob:; object-src 'none'; "
            "base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        )
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, fmt, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rig", type=Path, default=WEB / "example.json")
    parser.add_argument("--port", type=int, default=8317)
    parser.add_argument("--maestro", metavar="MCP_URL", help="Maestro Streamable HTTP MCP endpoint")
    parser.add_argument("--artnet-source", type=IPv4Address, metavar="IP",
                        help="Accept Art-Net only from this IPv4 sender")
    parser.add_argument("--lexicon-port", type=int, default=48624)
    parser.add_argument("--lexicon-token-file", type=Path,
                        default=Path.home() / ".config/lightstage-viewer/lexicon-token")
    parser.add_argument("--backup-dir", type=Path,
                        default=Path.home() / ".config/lightstage-viewer/show-backups",
                        help="Folder for the Download Show copy made before the first Save Cue")
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    rig = args.rig.read_bytes()
    json.loads(rig)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.rig = rig
        server.receiver = Receiver(str(args.artnet_source) if args.artnet_source else None)
        server.maestro = Maestro(args.maestro, str(args.backup_dir))
        server.lexicon = Lexicon(args.lexicon_port, args.lexicon_token_file)
        threading.Thread(target=server.receiver.listen, daemon=True).start()
        address = f"http://127.0.0.1:{server.server_port}"
        print(f"Lightstage Viewer  {address}  |  ArtDmx UDP 6454", flush=True)
        if args.open:
            webbrowser.open(address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
