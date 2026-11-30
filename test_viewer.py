import struct
import unittest
from unittest.mock import Mock, patch
from email.message import Message
from io import BytesIO
from types import SimpleNamespace
from viewer import Handler, Receiver, decode


def packet(sequence=1, slots=b'\x80\xff', universe=301):
    return b'Art-Net\0' + struct.pack('<H', 0x5000) + bytes([0, 14, sequence, 0]) + struct.pack('<H', universe) + struct.pack('>H', len(slots)) + slots


class ArtDmxTests(unittest.TestCase):
    def test_frame_and_validation(self):
        self.assertEqual(decode(packet()), (301, 1, b'\x80\xff'))
        for bad in [b'', packet()[:-1], packet(slots=b'123'), packet(universe=32768), b'bad'+packet()[3:]]:
            self.assertIsNone(decode(bad))

    def test_sequence_wrap_staleness_and_multiple_senders(self):
        r = Receiver()
        with patch('viewer.time.monotonic', return_value=10):
            r.accept(packet(255), 'a')
            r.accept(packet(1,b'ab'), 'a')
            r.accept(packet(254,b'cd'), 'a')
            self.assertEqual(r.snapshot('')['slots'],list(b'ab'))
            r.accept(packet(), 'b')
            self.assertFalse(r.snapshot('')['fresh'])
            self.assertTrue(r.snapshot('a / 301')['fresh'])
        with patch('viewer.time.monotonic', return_value=14):
            self.assertEqual(r.snapshot('a / 301')['slots'],[])
            self.assertEqual(r.snapshot('a / 301')['ageMs'], 4000)
            self.assertIsNone(r.snapshot('missing')['ageMs'])
            r.accept(packet(0,b'ef'), 'a')
            self.assertEqual(r.snapshot('a / 301')['slots'],list(b'ef'))


    def test_expected_sender_and_wire_universe(self):
        receiver = Receiver("192.0.2.12")
        receiver.accept(packet(), "192.0.2.13")
        self.assertEqual(receiver.snapshot("")["streams"], [])
        receiver.accept(packet(universe=42), "192.0.2.12")
        self.assertEqual(receiver.snapshot("")["universe"], 42)

    def test_capture_records_arrival_time_and_selected_stream_and_bounds_idle_sessions(self):
        receiver = Receiver()
        with patch('viewer.time.monotonic', return_value=10):
            receiver.accept(packet(), 'a')
            take = receiver.capture_action('start', {'stream': 'a / 301', 'patch': 'a' * 64})
        with patch('viewer.time.monotonic', return_value=10.125):
            receiver.accept(packet(2, b'ab'), 'b')
            receiver.accept(packet(2, b'cd'), 'a')
        with patch('viewer.time.monotonic', return_value=612):
            self.assertFalse(receiver.capture_action('status', {})['recording'])
            result = receiver.capture_action('download', {'id': take['id']})
            self.assertEqual(result['durationMs'], 600000)
            self.assertEqual(result['frames'], [[0, 1, 'gP8='], [125, 2, 'Y2Q=']])


class BrowserBoundaryTests(unittest.TestCase):
    def handler(self, path, host="localhost:8317", site="same-origin"):
        handler = object.__new__(Handler)
        handler.server = SimpleNamespace(server_port=8317, rig=b"{}", receiver=Receiver())
        handler.path = path
        handler.headers = Message()
        handler.headers["Host"] = host
        handler.headers["Sec-Fetch-Site"] = site
        handler.send_error = Mock()
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.wfile = BytesIO()
        return handler

    def test_read_routes_require_local_browser_context(self):
        for path in ("/", "/rig.json", "/frame", "/api/stage", "/api/players"):
            for host, site in (("other.example:8317", "same-origin"), ("localhost:8317", "cross-site")):
                with self.subTest(path=path, host=host, site=site):
                    handler = self.handler(path, host, site)
                    handler.do_GET()
                    handler.send_error.assert_called_once_with(403)
                    handler.send_response.assert_not_called()

    def test_lexicon_audio_route_takes_only_numeric_ids(self):
        for path in ("/lexicon-audio/1/..%2Fetc", "/lexicon-audio/1", "/lexicon-audio/a/2", "/lexicon-audio/1/2/3"):
            with self.subTest(path=path):
                handler = self.handler(path)
                handler.server.lexicon = Mock()
                handler.do_GET()
                handler.send_error.assert_called_once_with(404)
                handler.server.lexicon.playlist_audio.assert_not_called()

    def test_players_route_lists_the_finder_snapshot(self):
        handler = self.handler("/api/players")
        handler.server.players = Mock()
        handler.server.players.snapshot.return_value = {"players": [{"address": "169.254.10.20"}], "error": ""}
        handler.do_GET()
        handler.send_response.assert_called_once_with(200)
        self.assertIn(b'"169.254.10.20"', handler.wfile.getvalue())

    def test_viewer_returns_anti_framing_headers(self):
        handler = self.handler("/")
        handler.do_GET()
        handler.send_response.assert_called_once_with(200)
        handler.send_header.assert_any_call("X-Frame-Options", "DENY")
        csp = next(args[1] for args, _ in handler.send_header.call_args_list if args[0] == "Content-Security-Policy")
        self.assertIn("frame-ancestors 'none'", csp)

    def test_write_routes_require_browser_origin_and_json(self):
        handler = self.handler("/api/preview-end")
        handler.do_POST()
        handler.send_error.assert_called_once_with(403)
        handler.send_error.reset_mock()
        handler.headers["Origin"] = "http://localhost:8317"
        handler.headers["X-Lightstage-Action"] = "1"
        handler.headers["Content-Type"] = "text/plain"
        handler.do_POST()
        handler.send_error.assert_called_once_with(415)

    def test_pdf_import_preserves_origin_and_upload_limits(self):
        handler = self.handler("/api/fixture-manual")
        handler.do_POST()
        handler.send_error.assert_called_once_with(403)
        handler.send_error.reset_mock()
        handler.headers["Origin"] = "http://localhost:8317"
        handler.headers["X-Lightstage-Action"] = "1"
        handler.headers["Content-Type"] = "application/pdf"
        handler.headers["Content-Length"] = str(13 * 1024 * 1024)
        handler.do_POST()
        handler.send_error.assert_called_once_with(413)


class ShellTests(unittest.TestCase):
    """The modes shell moves existing controls; a missing file or id breaks the page silently."""

    def test_every_module_the_page_imports_is_served(self):
        import re
        from pathlib import Path
        import viewer
        web = Path(__file__).with_name("web")
        pending, seen = ["app.js"], set()
        while pending:
            name = pending.pop()
            if name in seen:
                continue
            seen.add(name)
            self.assertIn("/" + name, viewer.ASSETS, name + " is imported but not served")
            for a, b in re.findall(r'from "\./([\w.-]+\.js)"|import "\./([\w.-]+\.js)"', (web / name).read_text()):
                pending.append(a or b)
        self.assertIn("shell.js", seen)

    def test_shell_finds_every_element_it_uses(self):
        import re
        from pathlib import Path
        web = Path(__file__).with_name("web")
        ids = set(re.findall(r'id="([\w-]+)"', (web / "index.html").read_text()))
        used = set(re.findall(r'el\("([\w-]+)"\)', (web / "shell.js").read_text()))
        self.assertFalse(used - ids, "shell.js uses ids missing from index.html")

    def test_signal_chain_opens_existing_setup_steps(self):
        import re
        from pathlib import Path
        page = (Path(__file__).with_name("web") / "index.html").read_text()
        chain = re.search(r'<div id="chain".*?</div>', page, re.S).group(0)
        targets = set(re.findall(r'data-step="([\w-]+)"', chain))
        steps = set(re.findall(r'<details class="step"[^>]*data-step="([\w-]+)"', page))
        self.assertTrue(targets)
        self.assertFalse(targets - steps, "a chain node opens a Setup step that does not exist")
