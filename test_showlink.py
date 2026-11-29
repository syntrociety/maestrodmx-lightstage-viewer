from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from showlink import Lexicon, with_marker


class ShowLinkTests(TestCase):
    def test_replaces_conflicting_light_markers_and_preserves_other_text(self):
        self.assertEqual(
            with_marker("First [licht:old]\nMix [licht:other] notes", "[licht:new]"),
            "First [licht:new]\nMix  notes",
        )
        self.assertEqual(with_marker("Mix notes", "[licht:new]"), "Mix notes [licht:new]")

    def test_assign_saves_stable_show_id_and_retains_other_tags(self):
        identifier = "01234567-89ab-cdef-0123-456789abcdef"
        marker = "[licht:0123456789abcdef0123456789abcdef]"
        with TemporaryDirectory() as temp:
            lexicon = Lexicon(48624, Path(temp) / "token")
            with patch.object(lexicon, "api") as api:
                api.side_effect = [
                    {"data": {"track": {"id": 42, "title": "Track", "tags": [2, 5],
                                        "comment": "Mix note [licht:old]"}}},
                    {"data": {"categories": [{"id": 3, "label": "MaestroDMX"}],
                              "tags": [{"id": 5, "categoryId": 3, "label": "Previous"}]}},
                    {"id": 6},
                    {"data": {"track": {"id": 42, "title": "Track", "tags": [6, 2],
                                        "comment": "Mix note " + marker}}},
                ]
                result = lexicon.assign(42, identifier, "New show")
                self.assertEqual(result["marker"], marker)
                api.assert_called_with("/track", "PATCH", {
                    "id": 42, "edits": {"comment": "Mix note " + marker, "tags": [2, 6]},
                })


from contextlib import contextmanager
import json
import os

from showlink import IntegrationError, Maestro, colour_hex, merged_cue

CUE = {
    "id": "cue-1", "name": "L01 - Lift", "duration": -1,
    "transition": {"inDuration": 1, "outDuration": 1, "type": "TRANSITION_TYPE_CROSSFADE"},
    "params": [
        {"zone": 1, "patternId": "Beam", "paletteId": "p1", "brightness": 0.52, "motion": 0.42},
        {"zone": 3, "patternId": "All Black", "brightness": 0},
    ],
}
SHOW_ID = "b0444317-730a-4138-8697-92179cd2d69b"


class FakeMaestro(Maestro):
    def __init__(self, backup_dir):
        super().__init__("http://maestro.test/mcp", backup_dir)
        self.calls = []
        self.cue = json.loads(json.dumps(CUE))

    @contextmanager
    def session(self):
        def call(name, **arguments):
            self.calls.append((name, arguments))
            if name == "get_show":
                return {"show": {"id": SHOW_ID, "name": "01 - CORE", "cues": [self.cue]}}
            if name == "export_show":
                return {"show": {"id": SHOW_ID, "name": "01 - CORE", "cues": [self.cue]}, "version": 1}
            if name == "update_cue":
                self.cue = json.loads(arguments["cue_json"])
            return {}
        yield call


class CueEditingTests(TestCase):
    def test_merges_only_known_fields_and_keeps_the_cue_id(self):
        cue = merged_cue(CUE, {
            "name": " Lift ", "id": "other", "transition": {"inDuration": 2.5},
            "params": [{"zone": 1, "brightness": 0.6, "patternId": "Dance", "zone_hack": 1}],
        })
        self.assertEqual(cue["id"], "cue-1")
        self.assertEqual(cue["name"], "Lift")
        self.assertEqual(cue["transition"], {"inDuration": 2.5, "outDuration": 1, "type": "TRANSITION_TYPE_CROSSFADE"})
        self.assertEqual(cue["params"][0]["brightness"], 0.6)
        self.assertEqual(cue["params"][0]["patternId"], "Dance")
        self.assertNotIn("zone_hack", cue["params"][0])
        self.assertEqual(CUE["params"][0]["brightness"], 0.52)

    def test_rejects_unknown_zones_and_out_of_range_values(self):
        for change in ({"params": [{"zone": 9, "brightness": 0.5}]},
                       {"params": [{"zone": 1, "brightness": 1.5}]},
                       {"duration": 0}, {"transition": {"type": "SNAP"}}):
            with self.assertRaises(IntegrationError):
                merged_cue(CUE, change)

    def test_saves_one_cue_after_a_single_show_backup(self):
        with TemporaryDirectory() as temp:
            maestro = FakeMaestro(temp)
            first = maestro.save_cue(SHOW_ID, "cue-1", {"params": [{"zone": 1, "brightness": 0.6}]})
            maestro.save_cue(SHOW_ID, "cue-1", {"params": [{"zone": 1, "brightness": 0.7}]})
            names = [name for name, _ in maestro.calls]
            self.assertEqual(names.count("export_show"), 1)
            self.assertLess(names.index("export_show"), names.index("update_cue"))
            self.assertNotIn("show_update", names)
            self.assertTrue(os.path.exists(first["backup"]))
            self.assertEqual(maestro.cue["params"][0]["brightness"], 0.7)

    def test_palettes_read_built_in_packed_colours_and_groups(self):
        maestro = Maestro(None)
        maestro.cache["palettes"] = [
            {"paletteId": "8", "name": "Tribute", "hexColors": ["28309", "16753664"], "readOnly": True},
            {"paletteId": "9", "name": "Group", "type": "GROUP", "children": [{"id": "8"}], "readOnly": True},
        ]
        palettes = maestro.palettes({"color": {"palettes": [{"paletteId": "u1", "name": "Mine", "colors": [{"r": 0, "g": 0, "b": 1}]}]}})
        self.assertEqual(palettes["8"]["colors"], ["#006e95", "#ffa400"])
        self.assertEqual(palettes["9"]["colors"], ["#006e95", "#ffa400"])
        self.assertEqual(palettes["u1"]["colors"], ["#0000ff"])
        self.assertEqual(palettes["u1"]["colorChannels"], [{"r": 0, "g": 0, "b": 1}])
        self.assertEqual(palettes["8"]["colorChannels"], palettes["9"]["colorChannels"])

    def test_colour_hex_mixes_white_and_amber(self):
        self.assertEqual(colour_hex({"r": 1, "g": 0, "b": 0}), "#ff0000")
        self.assertEqual(colour_hex({"r": 0, "g": 0, "b": 0, "w": 2}), "#ffffff")


class StageAndValidationTests(TestCase):
    def test_numbers_switches_and_shapes_are_type_checked(self):
        for bad in ({"brightness": "high"}, {"brightness": True}, {"audioReactivity": 1},
                    {"shape": "SIDEWAYS"}, {"patternId": ""}, {"patternId": "x" * 81}):
            with self.assertRaises(IntegrationError):
                merged_cue(CUE, {"params": [{"zone": 1, **bad}]})
        cue = merged_cue(CUE, {"params": [{"zone": 1, "shape": "MIRROR", "audioReactivity": False, "paletteId": None}]})
        self.assertEqual(cue["params"][0]["shape"], "MIRROR")
        self.assertNotIn("paletteId", cue["params"][0])

    def test_stage_distinguishes_artnet_universes_from_usb(self):
        stage = {"id": "s", "name": "Club", "fixtureGroup": [], "fixture": [
            {"id": "a", "name": "A", "index": 0, "port": 0, "framedriverId": "net", "attribute": [{"name": "Dimmer", "type": "MASTER_DIMMER"}]},
            {"id": "b", "name": "B", "index": 0, "port": 1, "framedriverId": "net", "attribute": [{"name": "Dimmer", "type": "MASTER_DIMMER"}]},
            {"id": "c", "name": "C", "index": 0, "framedriverId": "usb", "attribute": [{"name": "Dimmer", "type": "MASTER_DIMMER"}]},
        ]}
        maestro = Maestro("http://maestro.test/mcp")

        drivers = {"frameDrivers": [
            {"id": "net", "type": "ARTNET", "ports": [{"id": 0}, {"id": 1}]},
            {"id": "usb", "type": "USB_DMX"},
        ]}

        @contextmanager
        def session():
            yield lambda name, **arguments: stage if name == "get_active_stage" else drivers
        maestro.session = session
        result = {f["id"]: f for f in maestro.stage()["fixtures"]}
        self.assertTrue(result["a"]["enabled"])
        self.assertTrue(result["c"]["enabled"])  # USB is still available in Simulation
        self.assertEqual([result[k]["universe"] for k in "abc"], [0, 1, None])
        self.assertEqual([result[k]["output"] for k in "abc"], ["net", "net", "usb"])

    def test_preview_end_requires_playback_confirmation(self):
        maestro = Maestro("http://maestro.test/mcp")
        seen = []
        states = iter((True, False))

        @contextmanager
        def session():
            def call(name):
                seen.append(name)
                return {"previewEnabled": next(states)} if name == "get_playback_state" else {}
            yield call

        maestro.session = session
        self.assertEqual(maestro.preview_end(), {"preview": False})
        self.assertEqual(seen, ["show_preview_end", "get_playback_state", "get_playback_state"])

    def test_transport_after_preview_started_from_another_client(self):
        maestro = Maestro("http://maestro.test/mcp")
        calls = []
        @contextmanager
        def session():
            def call(name, **kwargs):
                calls.append(name)
                return {"previewEnabled": True}
            yield call
        maestro.session = session
        for action in ("next", "previous", "play", "pause", "start"):
            with self.assertRaisesRegex(IntegrationError, "Stop Preview"):
                maestro.transport(action, identifier="11111111-1111-4111-8111-111111111111")
        self.assertEqual(calls, ["get_playback_state"] * 5)

    def test_lexicon_playlists_tracks_and_audio_stay_inside_the_playlist(self):
        with TemporaryDirectory() as temp:
            audio = Path(temp) / "Kick.mp3"
            audio.write_bytes(b"ID3")
            library = {
                7: {"id": 7, "title": "Kick", "artist": "A", "bpm": 124, "duration": 300.0, "location": str(audio)},
                8: {"id": 8, "title": "Gone", "artist": "B", "bpm": 122, "duration": 280.0,
                    "location": "/Volumes/NoSuchDrive-Lightstage/Gone.mp3"},
                9: {"id": 9, "title": "Elsewhere", "location": str(audio)},
            }
            tree = {"playlists": {"id": 5, "name": "ROOT", "type": 1, "playlists": [
                {"id": 10, "name": "Sets", "type": 1, "playlists": [
                    {"id": 11, "name": "lightstage", "type": 2, "playlists": []},
                    {"id": 12, "name": "Smart", "type": 3}]}]}}

            def api(path, method="GET", data=None, params=None, timeout=5):
                if path == "/playlists":
                    return {"data": tree}
                if path == "/playlist":
                    return {"data": {"playlist": {"id": params["id"], "name": "lightstage", "trackIds": [7, 8]}}}
                if path == "/track":
                    return {"data": {"track": library[params["id"]]}}
                raise AssertionError(path)

            lexicon = Lexicon(48624, Path(temp) / "token")
            with patch.object(lexicon, "api", side_effect=api):
                listed = lexicon.playlists("Lightstage")
                self.assertEqual([p["path"] for p in listed["playlists"]], ["Sets / lightstage", "Sets / Smart"])
                self.assertEqual(listed["default"], 11)
                tracks = lexicon.playlist_tracks(11)
                self.assertEqual([t["available"] for t in tracks["tracks"]], [True, False])
                self.assertEqual(tracks["missingDrives"], ["NoSuchDrive-Lightstage"])
                self.assertNotIn("location", tracks["tracks"][0])
                self.assertEqual(lexicon.playlist_audio(11, 7), audio)
                with self.assertRaises(IntegrationError):
                    lexicon.playlist_audio(11, 9)  # a file on disk, but not in this playlist
                with self.assertRaises(IntegrationError):
                    lexicon.playlist_audio(11, 8)  # in the playlist, but its drive is not connected

    def test_lexicon_player_sends_only_known_commands_and_reads_a_slim_position(self):
        with TemporaryDirectory() as temp:
            lexicon = Lexicon(48624, Path(temp) / "token")
            with patch.object(lexicon, "api", return_value={}) as api:
                lexicon.player("load", track_id=7)
                api.assert_called_with("/control", "POST", {"action": "MusicPlayer_Load", "parameters": {"id": 7}})
                lexicon.player("seek", seconds=12)
                api.assert_called_with("/control", "POST", {"action": "MusicPlayer_Seek", "parameters": {"seconds": 12.0}})
                lexicon.player("play")
                api.assert_called_with("/control", "POST", {"action": "MusicPlayer_Play"})
                for command, kwargs in (("eject", {}), ("load", {"track_id": "7"}), ("load", {}), ("seek", {"seconds": -1}),
                                        ("seek", {"seconds": True}), ("Application_SetRating", {})):
                    with self.subTest(command=command, kwargs=kwargs), self.assertRaises(IntegrationError):
                        lexicon.player(command, **kwargs)
            playing = {"data": {"track": {"id": 7, "duration": 300, "location": "/private/x.mp3", "cuepoints": []},
                                "currentTime": 12.5, "progress": 0.04}}
            with patch.object(lexicon, "api", return_value=playing):
                self.assertEqual(lexicon.playing(), {"trackId": 7, "currentTime": 12.5, "duration": 300.0})
            with patch.object(lexicon, "api", return_value={"data": {"track": None, "currentTime": None, "progress": None}}):
                self.assertEqual(lexicon.playing(), {"trackId": None, "currentTime": None, "duration": None})

    def test_lexicon_summary_ships_only_audio_filename(self):
        row = Lexicon.track_summary({"id": 1, "location": "/private/music/track.wav"})
        self.assertEqual(row["filename"], "track.wav")
        self.assertNotIn("location", row)

    def test_stage_reads_mode_name_from_user_library(self):
        stage = {"fixture": [{"id": "f", "name": "PAR", "fixtureProfileModeId": "mode-2", "index": 8,
                               "framedriverId": "usb", "attribute": [{"name": "Dimmer", "type": "DIMMER"}]}]}
        replies = {
            "get_active_stage": stage,
            "get_frame_drivers": {"frameDrivers": [{"id": "usb", "type": "USB_DMX"}]},
            "get_fixture_profiles": {
                "system": {"fixtureProfile": []},
                "user": {"fixtureProfile": [{"name": "Compar 50", "category": "PARs",
                                             "mode": [{"id": "mode-2", "name": "Basic"}]}]},
            },
        }
        maestro = Maestro("http://maestro.test/mcp")
        requested = []
        @contextmanager
        def session():
            def call(name):
                requested.append(name)
                return replies[name]
            yield call
        maestro.session = session
        fixture = maestro.stage()["fixtures"][0]
        self.assertEqual(fixture["modeName"], "Basic")
        self.assertEqual((fixture["profileName"], fixture["profileCategory"]), ("Compar 50", "PARs"))
        self.assertEqual(fixture["address"], 9)
        self.assertEqual(maestro.stage()["fixtures"][0]["attributes"], fixture["attributes"])
        self.assertEqual(requested.count("get_fixture_profiles"), 1)
