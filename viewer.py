"""Local, receive-only ArtDmx monitor and stage preview. Python 3.9+."""
import argparse
import json
import socket
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

WEB = Path(__file__).resolve().parent / "web"
ASSETS = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
          "/layout.js": ("layout.js", "text/javascript"), "/editor.js": ("editor.js", "text/javascript"),
          "/style.css": ("style.css", "text/css"), "/example.json": ("example.json", "application/json")}


def decode(packet):
    if len(packet) < 20 or packet[:10] != b"Art-Net\0\x00\x50":
        return None
    if int.from_bytes(packet[10:12], "big") < 14 or packet[15] & 128:
        return None
    length = int.from_bytes(packet[16:18], "big")
    if not 2 <= length <= 512 or length % 2 or len(packet) != 18 + length:
        return None
    return int.from_bytes(packet[14:16], "little"), packet[12], packet[18:]


ASSETS.update({"/" + name: (name, "text/javascript") for name in ("fixture.js", "modes.js", "scene3d.js")})


class Receiver:
    def __init__(self):
        self.streams = {}
        self.lock = threading.Lock()
        self.error = ""

    def accept(self, packet, sender):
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
                self.streams[key] = (now, sequence, data)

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
                    "slots": list(frame[2]) if fresh else [], "error": self.error}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        from urllib.parse import parse_qs
        url = urlparse(self.path)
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
        self.send_response(200)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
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
    parser.add_argument("--open", action="store_true")
    args = parser.parse_args()
    rig = args.rig.read_bytes()
    json.loads(rig)
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        server.rig = rig
        server.receiver = Receiver()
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
