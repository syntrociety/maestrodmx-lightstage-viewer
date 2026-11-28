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
