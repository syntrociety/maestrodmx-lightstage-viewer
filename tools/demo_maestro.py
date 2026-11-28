"""A stand-in for a MaestroDMX controller, for demos, screenshots and development.

It answers the MCP tools Lightstage Viewer uses with a fictional club: one Stage,
four zones, three shows and a set of palettes. Changes (Save Cue, transport) live
in memory until the process stops. Nothing here talks to real lights.

    python3 tools/demo_maestro.py            # http://127.0.0.1:8398/mcp
    python3 viewer.py --rig docs/demo/demo-layout.json --maestro http://127.0.0.1:8398/mcp --open
"""
import argparse
import copy
import json
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ZONES = [(1, "Motion"), (2, "Wash"), (3, "Laser"), (4, "Environment")]
GROUPS = {name: f"00000000-0000-4000-8000-00000000000{zone}" for zone, name in ZONES}


def attrs(*pairs):
    return [{"name": name, "type": kind} for name, kind in pairs]


SHARK = attrs(("Pan", "PAN"), ("Pan fine", "PAN_FINE"), ("Tilt", "TILT"), ("Tilt fine", "TILT_FINE"),
              ("Pan/Tilt speed", "STATIC"), ("Dimmer", "MASTER_DIMMER"), ("Shutter/Strobe", "SHUTTER"),
              ("Red", "RED"), ("Green", "GREEN"), ("Blue", "BLUE"), ("White", "WARM_WHITE"),
              ("Color Temperature", "STATIC"), ("Color Macros", "STATIC"), ("Zoom", "ZOOM"), ("Beam", "STATIC"),
              ("Built-in programs", "STATIC"))
# As an FX snapshot would: a medium zoom (17°) and the three lenses opened a little (18°).
SHARK[13]["staticValue"] = {"value": 60}
SHARK[14]["staticValue"] = {"value": 20}
COMPAR = attrs(("Master Dimmer", "MASTER_DIMMER"), ("Strobe", "SHUTTER"), ("Red", "RED"), ("Green", "GREEN"),
               ("Blue", "BLUE"), ("White", "WARM_WHITE"), ("Amber", "AMBER"), ("UV", "UV"), ("Modes", "STATIC"))
UPLIGHT = attrs(("Master Dimmer", "MASTER_DIMMER"), ("Red", "RED"), ("Green", "GREEN"), ("Blue", "BLUE"),
                ("White", "WARM_WHITE"), ("Amber", "AMBER"), ("UV", "UV"), ("Strobe", "SHUTTER"),
                ("Program", "STATIC"), ("Program Speed", "STATIC"))
NANO = attrs(("Master Dimmer", "MASTER_DIMMER"), ("Red", "RED"), ("Green", "GREEN"), ("Blue", "BLUE"),
             ("White", "WARM_WHITE"), ("Strobe", "SHUTTER"), ("Function", "STATIC"), ("Function Speed", "STATIC"))
LASER = attrs(*[(name, "STATIC") for name in ("Mode", "Pattern", "Rotation Z", "Rotation X", "Rotation Y",
                                               "Offset X", "Offset Y", "Size X", "Size Y", "Drawing", "Scan speed",
                                               "Colour", "Colour speed")])


def fixture(fid, name, group, index, attributes, count=1):
    return {"id": fid, "enabled": True, "fixtureGroupId": GROUPS[group], "name": name, "framedriverId": "artnet",
            "port": 0, "index": index, "fixtureCount": count, "attribute": attributes}


STAGE = {
    "id": "demo-stage", "name": "Demo club",
    "fixture": [
        fixture("shark-l", "Shark Beam FX One - Left", "Motion", 0, SHARK),
        fixture("shark-r", "Shark Beam FX One - Right", "Motion", 16, SHARK),
        fixture("compar", "Compar 50", "Wash", 32, COMPAR, 8),
        fixture("nano", "Nano Spot ARC", "Environment", 168, NANO, 2),
        fixture("bbp94", "BBP94 Battery Uplight Par", "Environment", 229, UPLIGHT, 4),
        fixture("laser", "CS-1000RGB MK3", "Laser", 494, LASER),
    ],
    "fixtureGroup": [{"id": GROUPS[name], "name": name, "zone": zone, "enabled": True} for zone, name in ZONES],
}


def colour(r, g, b, w=0.0, am=0.0):
    return {"r": r, "g": g, "b": b, "w": w, "am": am, "u": 0}


PALETTES = [
    {"paletteId": "p-amber", "name": "Amber Glow", "colors": [colour(0.9, 0.55, 0.12, am=0.4)]},
    {"paletteId": "p-gold", "name": "Sunset Gold", "colors": [colour(1, 0.45, 0.1)]},
    {"paletteId": "p-blue", "name": "Deep Blue", "colors": [colour(0.03, 0.12, 0.45)]},
    {"paletteId": "p-teal", "name": "Ocean Teal", "colors": [colour(0, 0.5, 0.57)]},
    {"paletteId": "p-violet", "name": "Violet", "colors": [colour(0.45, 0.2, 0.75)]},
    {"paletteId": "p-white", "name": "Moon White", "colors": [colour(0.8, 0.86, 1, w=0.5)]},
    {"paletteId": "g-warm", "name": "Warm Room", "type": "GROUP",
     "children": [{"id": "p-amber"}, {"id": "p-gold"}, {"id": "p-white"}]},
    {"paletteId": "g-night", "name": "Night Water", "type": "GROUP",
     "children": [{"id": "p-blue"}, {"id": "p-teal"}, {"id": "p-violet"}]},
    {"paletteId": "200", "name": "Rainbow", "readOnly": True,
     "hexColors": ["16711680", "16753920", "16776960", "65280", "255", "9109759"]},
    {"paletteId": "201", "name": "Neon Retro", "readOnly": True, "hexColors": ["16711935", "65535", "16776960"]},
]


def zone(z, pattern, palette=None, brightness=0.5, **extra):
    entry = {"zone": z, "patternId": pattern, "brightness": brightness, "audioReactivity": pattern != "All Black",
             "blackout": False, "blackoutOnSilence": False, "allowBlackout": False, "allowBlinder": False,
             "allowStrobe": False, "allowFog": False, "allowEffect": False}
    if palette:
        entry["paletteId"] = palette
    entry.update(extra)
    return entry


def cue(name, motion, wash, env, laser=("All Black", None, 0)):
    return {"id": str(uuid.uuid5(uuid.NAMESPACE_URL, name)), "name": name, "duration": -1,
            "transition": {"inDuration": 2, "outDuration": 2, "type": "TRANSITION_TYPE_CROSSFADE"},
            "params": [zone(1, *motion[:3], **(motion[3] if len(motion) > 3 else {})),
                       zone(2, *wash[:3], **(wash[3] if len(wash) > 3 else {})),
                       zone(3, *laser), zone(4, *env[:3], **(env[3] if len(env) > 3 else {}))]}


SHOWS = [
    {"id": "11111111-1111-4111-8111-111111111111", "name": "01 - Warm Opening", "description": "Early evening",
     "cues": [
         cue("Doors", ("Beam", "p-amber", 0.2, {"motion": 0.1, "motionSpeed": 0.1}), ("Still", "g-warm", 0.3), ("Still", "p-amber", 0.25)),
         cue("Welcome", ("Beam", "g-warm", 0.35, {"motion": 0.25, "motionSpeed": 0.2}), ("Ambient", "g-warm", 0.4, {"intensity": 0.3, "background": 0.8}), ("Ambient", "p-gold", 0.35, {"intensity": 0.2, "background": 0.8})),
         cue("Glow", ("Beam", "p-gold", 0.4, {"motion": 0.3, "motionSpeed": 0.25}), ("Chill", "g-warm", 0.5, {"intensity": 0.35, "background": 0.7}), ("Still", "p-amber", 0.4)),
         cue("Lift", ("Beam", "g-night", 0.55, {"motion": 0.45, "motionSpeed": 0.4}), ("Energetic", "g-night", 0.6, {"intensity": 0.45, "background": 0.5}), ("Ambient", "p-violet", 0.45, {"intensity": 0.3, "background": 0.7})),
         cue("Peak", ("Dance", "p-white", 0.8, {"motion": 0.7, "motionSpeed": 0.6, "intensity": 0.75, "background": 0.4}), ("Dance", "200", 0.85, {"intensity": 0.7, "background": 0.3}), ("Energetic", "201", 0.6, {"intensity": 0.5, "background": 0.4}), ("Still", "201", 0.4)),
         cue("Afterglow", ("Beam", "p-amber", 0.25, {"motion": 0.2, "motionSpeed": 0.15}), ("Still", "p-gold", 0.3), ("Still", "p-amber", 0.3)),
     ]},
    {"id": "22222222-2222-4222-8222-222222222222", "name": "02 - Night Drive", "description": "Late set",
     "cues": [
         cue("Dark Water", ("Beam", "g-night", 0.5, {"motion": 0.5, "motionSpeed": 0.4}), ("Chill", "g-night", 0.5, {"intensity": 0.4, "background": 0.6}), ("Ambient", "p-blue", 0.4, {"intensity": 0.3, "background": 0.7})),
         cue("Drive", ("Beam", "p-violet", 0.7, {"motion": 0.6, "motionSpeed": 0.6}), ("Party", "201", 0.75, {"intensity": 0.7, "background": 0.3}), ("Energetic", "p-teal", 0.5, {"intensity": 0.5, "background": 0.4})),
     ]},
    {"id": "33333333-3333-4333-8333-333333333333", "name": "03 - Commissioning", "description": "Test patterns",
     "cues": [cue("All white", ("Beam", "p-white", 1), ("Still", "p-white", 1), ("Still", "p-white", 1))]},
]

PATTERNS = {"manifests": [
    {"id": "Maestro Patterns", "name": "Maestro", "patterns": [
        {"id": p, "name": p, "params": [{"param": k} for k in keys],
         "advancedParams": [{"param": a} for a in ("allowStrobe", "allowBlackout", "allowBlinder", "allowFog", "allowEffect")]}
        for p, keys in [("Still", ["brightness", "blackout", "blackoutOnSilence"]),
                        ("Beam", ["brightness", "motion", "motionSpeed", "blackout", "blackoutOnSilence"])]
        + [(p, ["brightness", "intensity", "background", "motion", "motionSpeed", "blackout", "blackoutOnSilence"])
           for p in ("Ambient", "Chill", "Energetic", "Dance", "Party")]]},
    {"id": "Core Patterns", "name": "Core", "patterns": [
        {"id": "Solid Color", "name": "Solid Colour", "params": [{"param": "brightness", "name": "Brightness"},
                                                                  {"param": "energy", "name": "Colour Select"}]},
        {"id": "All Black", "name": "All Black", "params": []}]},
]}


class Demo:
    def __init__(self):
        self.shows = copy.deepcopy(SHOWS)
        self.loaded = self.shows[0]["id"]
        self.index = 0
        self.status = "PATTERN_STATUS_PLAYING"
        self.preview = None

    def show(self, sid):
        return next((s for s in self.shows if s["id"] == sid), None)

    def call(self, name, args):
        show = self.show(self.loaded)
        if name == "get_active_stage":
            return STAGE
        if name == "get_frame_drivers":
            return {"frameDrivers": [{"id": "artnet", "type": "ARTNET", "enabled": True, "ports": [{"id": 0}]}]}
        if name == "get_show_list":
            return {"show": [{"id": s["id"], "name": s["name"]} for s in self.shows], "selected": self.loaded}
        if name == "get_selected_show":
            return show
        if name in ("get_show", "export_show"):
            found = self.show(args.get("show_id"))
            if not found:
                raise KeyError("show")
            return {"show": found, "version": 1, "type": "show"} if name == "export_show" else {"show": found}
        if name == "get_zone_configs":
            return {"zones": [{"zone": z, "name": n} for z, n in ZONES]}
        if name == "get_color_palettes":
            return {"palettes": PALETTES}
        if name == "get_pattern_info":
            return PATTERNS
        if name == "get_playback_state":
            current = show["cues"][self.index]
            return {"mode": "PATTERN_MODE_SHOW", "status": self.status, "playIndex": self.index,
                    "showId": self.loaded, "currentCue": current,
                    "params": (self.preview or current)["params"], "previewEnabled": self.preview is not None}
        if name == "show_load":
            if not self.show(args.get("show_id")):
                raise KeyError("show")
            self.loaded, self.index, self.status = args["show_id"], 0, "PATTERN_STATUS_STOPPED"
            return "ok"
        if name == "show_play":
            self.status = "PATTERN_STATUS_PLAYING"
            return "ok"
        if name == "show_pause":
            self.status = "PATTERN_STATUS_PAUSED"
            return "ok"
        if name == "show_next_cue":
            self.index = min(self.index + 1, len(show["cues"]) - 1)
            return "ok"
        if name == "show_previous_cue":
            self.index = max(self.index - 1, 0)
            return "ok"
        if name == "show_start_cue":
            self.index = max(0, min(int(args["index"]), len(show["cues"]) - 1))
            self.status = "PATTERN_STATUS_PLAYING"
            return "ok"
        if name == "show_preview_cue":
            self.preview = json.loads(args["cue_json"])
            return "ok"
        if name == "show_preview_end":
            self.preview = None
            return "ok"
        if name in ("update_cue", "add_cue"):
            target = self.show(args["show_id"])
            data = json.loads(args["cue_json"])
            if name == "add_cue":
                data["id"] = str(uuid.uuid4())
                target["cues"].insert(int(args.get("index", len(target["cues"]))), data)
            else:
                position = next(i for i, c in enumerate(target["cues"]) if c["id"] == data["id"])
                target["cues"][position] = data
            return "ok"
        raise KeyError(name)


DEMO = Demo()


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))) or b"{}")
        method, ident = body.get("method"), body.get("id")
        if ident is None:  # notification
            self.send_response(202)
            self.end_headers()
            return
        if method == "initialize":
            result = {"protocolVersion": "2025-03-26", "capabilities": {"tools": {}},
                      "serverInfo": {"name": "demo-maestro", "version": "1"}}
        elif method == "tools/call":
            params = body.get("params", {})
            try:
                value = DEMO.call(params.get("name"), params.get("arguments") or {})
                text = value if isinstance(value, str) else json.dumps(value)
                result = {"content": [{"type": "text", "text": text}]}
            except (KeyError, ValueError, StopIteration):
                result = {"content": [{"type": "text", "text": "error"}], "isError": True}
        else:
            result = {}
        data = json.dumps({"jsonrpc": "2.0", "id": ident, "result": result}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Mcp-Session-Id", "demo")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_DELETE(self):
        self.send_response(204)
        self.end_headers()

    def log_message(self, *args):
        pass


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=8398)
    port = parser.parse_args().port
    with ThreadingHTTPServer(("127.0.0.1", port), Handler) as server:
        print(f"Demo Maestro  http://127.0.0.1:{port}/mcp", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
