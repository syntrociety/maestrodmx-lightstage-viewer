from unittest import TestCase
from fixture_manual import parse_manual, extract_manual
from showlink import IntegrationError


class FixtureManualTests(TestCase):
    def test_compact_mode_variants_and_continuations(self):
        result = parse_manual(
            "Ayra Compar 50\f3CH1 mode:\n1   Red   000-255\n2   Green   000-255\n3   Blue   000-255"
            "\n3CH2 mode:\n1   Master dimmer   000-255\n2   Strobe   000-004 No function"
            "\n                  005-255 Strobe\f3   Operating mode selection   000-004 No function"
        )
        self.assertEqual([m["name"] for m in result["modes"]], ["3 Channel 1", "3 Channel 2"])
        second = result["modes"][1]["channels"]
        self.assertEqual([c["kind"] for c in second], ["DIMMER", "SHUTTER", "STATIC"])
        self.assertEqual(second[1]["ranges"][-1]["high"], 255)
        self.assertEqual(second[2]["page"], 3)

    def test_generic_pdf_requires_complete_numbered_mode(self):
        with self.assertRaises(IntegrationError):
            parse_manual("Generic PAR\n4 Channel Mode:\n1   Red   000-255\n3   White   000-255")
        with self.assertRaises(IntegrationError):
            extract_manual(b"this is not a PDF")

    def test_shark_channel_blocks_and_manual_rgbw_steps(self):
        result = parse_manual(
            "Showtec Shark Beam FX One\n8 channels\nChannel 1 – Horizontal movement (Pan)"
            "\nGradual adjustment (0-255, 128-center).\nChannel 2 – Vertical movement (Tilt)"
            "\nChannel 3 – Dimmer\n0-255  Intensity\nChannel 4 – Strobe/Shutter"
            "\n0-9  Shutter open\n10-250  Strobe\n251-255  Shutter open"
            "\nChannel 5 – Color Macros\n11-20  Red (R255, G000, B000, W000)"
            "\nChannel 6 – Zoom\nChannel 7 – Beam\fChannel 8 – Functions"
        )
        mode = result["modes"][0]["channels"]
        self.assertEqual(mode[0]["kind"], "PAN")
        self.assertEqual(mode[0]["ranges"][0]["high"], 255)
        self.assertEqual(mode[3]["default"], 255)
        self.assertEqual(mode[4]["kind"], "COLOR_WHEEL")
        self.assertEqual(mode[4]["ranges"][0]["rgbw"], [255, 0, 0, 0])

    def test_zr_merged_ranges(self):
        result = parse_manual(
            "JEM ZR25\f1 Channel Mode (RECEIVE 1C)\n         0-12     Idle"
            "\n1        13-240   Fog level\n         241-255  Full"
            "\f2 Channel Mode (RECEIVE 2C)\n       0-12 Idle\n       13-240 Fog"
            "\n       241-255 Full\n       0-50 Idle\n       51-100 Prime"
            "\n       101-150 Idle\n       151-200 Shutdown\n       201-255 Standby"
        )
        self.assertEqual([m["count"] for m in result["modes"]], [1, 2])
        self.assertEqual(result["modes"][1]["channels"][1]["default"], 0)
