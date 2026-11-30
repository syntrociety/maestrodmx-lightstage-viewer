"""Finds Engine DJ players on the local network from their StageLinq announcements (UDP 51337).

Receive-only, apart from one empty datagram per player on macOS (see `_reach`). Python 3.9+.
"""
import re
import socket
import sys
import threading
import time
from ipaddress import IPv4Address

PORT = 51337
MAGIC = b"airD"
HOWDY, EXIT = "DISCOVERER_HOWDY_", "DISCOVERER_EXIT_"
STALE = 10.0  # players announce about once a second
# Board codes of standalone units (JP13 is an SC6000, JC11 a PRIME 4, NH08 a Mixstream Pro, RMZ2 a SYSTEM ONE).
BOARD = re.compile(r"^(J[CP]\d+S?|NH\d+S?|RMZ\d+)$")
IP_RECVIF, IP_BOUND_IF = 20, 25  # macOS
REACH_EVERY = 60.0


def _netstring(packet, at):
    if at + 4 > len(packet):
        raise ValueError("truncated length")
    size = int.from_bytes(packet[at:at+4], "big")
    end = at + 4 + size
    if size % 2 or size > 512 or end > len(packet):
        raise ValueError("bad string")
    return packet[at+4:end].decode("utf-16-be"), end


def parse(packet):
    """One announcement as a dict, or None when it is not a StageLinq discovery message."""
    if len(packet) < 20 + 4*4 + 2 or packet[:4] != MAGIC:
        return None
    try:
        at = 20
        name, at = _netstring(packet, at)
        action, at = _netstring(packet, at)
        software, at = _netstring(packet, at)
        version, at = _netstring(packet, at)
    except (ValueError, UnicodeDecodeError):
        return None
    if action not in (HOWDY, EXIT) or at + 2 > len(packet):
        return None
    return {"token": packet[4:20].hex(), "name": name, "action": action, "software": software,
            "version": version, "port": int.from_bytes(packet[at:at+2], "big")}


class PlayerFinder:
    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.lock = threading.Lock()
        self.devices = {}  # address -> {"seen", "services": {software: (name, version, port, seen)}, "ifindex"}
        self.reached = {}
        self.error = ""

    def accept(self, packet, address, ifindex=None):
        message = parse(packet)
        if message is None:
            return None
        now = self.clock()
        with self.lock:
            device = self.devices.setdefault(address, {"seen": now, "services": {}, "ifindex": None})
            if message["action"] == EXIT:
                device["services"].pop(message["software"], None)
                if not device["services"]:
                    del self.devices[address]
                return message
            device["seen"] = now
            device["ifindex"] = ifindex or device["ifindex"]
            device["services"][message["software"]] = (message["name"], message["version"], message["port"], now)
        return message

    def snapshot(self):
        now = self.clock()
        players = []
        with self.lock:
            for address, device in list(self.devices.items()):
                services = {k: v for k, v in device["services"].items() if now - v[3] < STALE}
                if not services:
                    del self.devices[address]
                    continue
                device["services"] = services
                board = next((k for k in services if BOARD.match(k)), None)
                name, version = services[board][:2] if board else next(iter(services.values()))[:2]
                players.append({"address": address, "name": name, "model": name.upper(),
                                "board": board, "firmware": version if board else None,
                                "player": board is not None,
                                "services": sorted(f"{k} {v[1]}" for k, v in services.items()),
                                "seenMs": round((now - device["seen"]) * 1000),
                                "console": f"http://{address}:8080/" if board else None})
        players.sort(key=lambda p: (not p["player"], IPv4Address(p["address"])))
        return {"players": players, "error": self.error}

    def _reach(self, address, ifindex):
        """macOS routes an unknown 169.254 address over the primary interface (often Wi-Fi), so a
        browser cannot open a player that is cabled to another one. One empty datagram bound to the
        interface the announcement came in on makes macOS route that address there (and keeps the
        route fresh while the player is seen)."""
        if sys.platform != "darwin" or not ifindex or not IPv4Address(address).is_link_local:
            return
        now = self.clock()
        if now - self.reached.get(address, -REACH_EVERY) < REACH_EVERY:
            return
        self.reached[address] = now
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                udp.setsockopt(socket.IPPROTO_IP, IP_BOUND_IF, ifindex)
                udp.sendto(b"", (address, 9))  # discard port; nothing listens
        except OSError:
            pass

    def listen(self):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
                udp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                if hasattr(socket, "SO_REUSEPORT"):
                    udp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)  # Engine DJ or others may listen too
                darwin = sys.platform == "darwin"
                if darwin:
                    udp.setsockopt(socket.IPPROTO_IP, IP_RECVIF, 1)
                udp.bind(("", PORT))
                while True:
                    if darwin:
                        packet, ancillary, _, sender = udp.recvmsg(2048, socket.CMSG_SPACE(64))
                        ifindex = next((int.from_bytes(raw[2:4], sys.byteorder) for level, kind, raw in ancillary
                                        if level == socket.IPPROTO_IP and kind == IP_RECVIF and len(raw) >= 4), None)
                    else:
                        packet, sender = udp.recvfrom(2048)
                        ifindex = None
                    if self.accept(packet, sender[0], ifindex):
                        self._reach(sender[0], ifindex)
        except OSError as exc:
            self.error = f"UDP {PORT} unavailable ({exc.strerror})."
