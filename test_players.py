import unittest

from players import EXIT, HOWDY, PlayerFinder, parse


def netstring(text):
    raw = text.encode("utf-16-be")
    return len(raw).to_bytes(4, "big") + raw


def announcement(name="sc6000", action=HOWDY, software="JP13", version="5.3.0", port=51340, token=b"\x11" * 16):
    return b"airD" + token + netstring(name) + netstring(action) + netstring(software) + netstring(version) + port.to_bytes(2, "big")


class Clock:
    def __init__(self):
        self.now = 100.0

    def __call__(self):
        return self.now


class ParseTest(unittest.TestCase):
    def test_reads_a_player_announcement(self):
        self.assertEqual(parse(announcement()), {
            "token": "11" * 16, "name": "sc6000", "action": HOWDY, "software": "JP13",
            "version": "5.3.0", "port": 51340})

    def test_rejects_other_and_broken_packets(self):
        good = announcement()
        for packet in (b"", b"Art-Net\x00" + good[8:], good[:30], good[:-1], b"airD" + b"\x00" * 16 + b"\xff\xff\xff\xff",
                       announcement(action="SOMETHING_ELSE")):
            self.assertIsNone(parse(packet), packet[:12])


class FinderTest(unittest.TestCase):
    def test_lists_a_player_once_with_its_services_and_console(self):
        clock = Clock()
        finder = PlayerFinder(clock)
        finder.accept(announcement(software="OfflineAnalyzer", version="1.0.0", port=35373), "169.254.10.20", 7)
        finder.accept(announcement(), "169.254.10.20", 7)
        finder.accept(announcement(name="Engine DJ", software="Engine DJ", version="4.3.0", token=b"\x22" * 16), "192.0.2.5")
        players = finder.snapshot()["players"]
        self.assertEqual([p["address"] for p in players], ["169.254.10.20", "192.0.2.5"])
        deck = players[0]
        self.assertEqual((deck["model"], deck["board"], deck["firmware"], deck["player"]), ("SC6000", "JP13", "5.3.0", True))
        self.assertEqual(deck["console"], "http://169.254.10.20:8080/")
        self.assertEqual(deck["services"], ["JP13 5.3.0", "OfflineAnalyzer 1.0.0"])
        self.assertEqual((players[1]["player"], players[1]["console"]), (False, None))

    def test_players_sort_by_address_and_drop_when_silent_or_leaving(self):
        clock = Clock()
        finder = PlayerFinder(clock)
        finder.accept(announcement(), "169.254.200.9")
        finder.accept(announcement(token=b"\x33" * 16), "169.254.27.7")
        self.assertEqual([p["address"] for p in finder.snapshot()["players"]], ["169.254.27.7", "169.254.200.9"])
        finder.accept(announcement(action=EXIT), "169.254.27.7")
        self.assertEqual([p["address"] for p in finder.snapshot()["players"]], ["169.254.200.9"])
        clock.now += 11
        self.assertEqual(finder.snapshot()["players"], [])

    def test_a_new_address_after_a_restart_replaces_the_old_one(self):
        clock = Clock()
        finder = PlayerFinder(clock)
        finder.accept(announcement(), "169.254.85.1")
        clock.now += 30
        finder.accept(announcement(), "169.254.127.1")
        self.assertEqual([p["address"] for p in finder.snapshot()["players"]], ["169.254.127.1"])


if __name__ == "__main__":
    unittest.main()
