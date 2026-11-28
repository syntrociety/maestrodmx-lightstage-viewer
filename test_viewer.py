import struct
import unittest
from unittest.mock import patch
from viewer import Receiver, decode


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
            r.accept(packet(0,b'ef'), 'a')
            self.assertEqual(r.snapshot('a / 301')['slots'],list(b'ef'))
