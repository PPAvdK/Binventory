import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import binscan
from binscan import ApiError, BinScan, Camera, Inventory, KeyDecoder, Unavailable, product_key

LINK = "https://id.gs1.org/01/08710400317593?17=271231"


def type_code(decoder, text):
    """Speelt na wat een scanner aan toetsaanslagen stuurt."""
    plain = {v[0]: k for k, v in reversed(binscan.US_KEYS.items())}
    shifted = {v[1]: k for k, v in reversed(binscan.US_KEYS.items())}
    for ch in text:
        if ch == "\x1d":
            decoder.feed("LEFTCTRL", True); decoder.feed("RIGHTBRACE", True); decoder.feed("LEFTCTRL", False)
        elif ch in plain:
            decoder.feed(plain[ch], True); decoder.feed(plain[ch], False)
        else:
            decoder.feed("LEFTSHIFT", True); decoder.feed(shifted[ch], True); decoder.feed("LEFTSHIFT", False)
    return decoder.feed("ENTER", True)


class Decoding(unittest.TestCase):
    def test_all_kinds_of_codes_survive_the_keyboard(self):
        for code in ("8710400317593", LINK, "BINSCAN-IN", "]d201087104003175931727123110AB\x1d21x_9%"):
            self.assertEqual(type_code(KeyDecoder(), code), code)

    def test_product_key(self):
        for code in ("8710400317593", "08710400317593", LINK, "0108710400317593" + "17271231",
                     "(01)08710400317593(17)271231", "]d20108710400317593"):
            self.assertEqual(product_key(code), "8710400317593")
        self.assertEqual(product_key("00000096385074"), "96385074")


class Scanning(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.sent, self.online, self.sounds = [], True, []
        self.inv = Inventory("http://x", "k", Path(self.dir.name) / "q.json")
        self.inv.post = self.post
        self.app = BinScan(self.inv, mock.Mock(play=self.sounds.append), Camera("uit"))

    def post(self, body):
        if not self.online:
            raise Unavailable("offline")
        if body.get("code") == "bad":
            raise ApiError("HTTP 400")
        self.sent.append(body)
        return {"item": {"name": "Melk", "qty": 1}}

    def test_barcode_and_qr_on_the_same_pack_count_once(self):
        self.app.handle("8710400317593")
        self.app.handle(LINK)
        self.assertEqual(len(self.sent), 1)

    def test_modes(self):
        for c in ("BINSCAN-IN", "11111111", "binscan-op", "22222222", "33333333"):
            self.app.handle(c)
        self.assertEqual([(b["action"], b.get("qty")) for b in self.sent], [("in", None), ("set", 0), ("out", None)])

    def test_offline_scans_survive_a_restart_with_the_same_id(self):
        self.online = False
        self.app.handle("11111111")
        self.app.handle("22222222")
        self.assertEqual(self.sounds, ["queued", "queued"])
        ids = [b["id"] for b in json.loads((Path(self.dir.name) / "q.json").read_text())]
        again = Inventory("http://x", "k", Path(self.dir.name) / "q.json")
        again.post = self.post
        self.online = True
        again.flush()
        self.assertEqual([b["id"] for b in self.sent], ids)
        self.assertEqual(again.queue, [])

    def test_undo(self):
        self.app.handle("11111111")
        self.app.handle("BINSCAN-UNDO")
        self.assertEqual(self.sent[1]["undoId"], self.sent[0]["id"])
        self.online = False
        self.app.handle("22222222")
        self.app.handle("BINSCAN-UNDO")
        self.assertEqual(self.inv.queue, [])

    def test_a_rejected_scan_does_not_block_the_queue(self):
        self.app.handle("bad")
        self.app.handle("11111111")
        self.assertEqual(self.sounds, ["error", "ok"])
        self.assertEqual(self.inv.queue, [])


class Photos(unittest.TestCase):
    def test_photo_is_sent_only_for_unknown_products(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(binscan, "PHOTO_DIR", Path(d)):
            cam = Camera("uit")
            cam.cmd = ["cp", "/dev/null"]
            inv = mock.Mock(queue=[])
            for key, unknown in (("11111111", True), ("22222222", False)):
                cam.settle(inv, key, {"unknown": unknown}, cam.capture(key))
            inv.upload_photo.assert_called_once_with("11111111", b"")
            self.assertEqual(list(Path(d).iterdir()), [])
            self.assertIsNone(cam.capture("22222222"))


if __name__ == "__main__":
    unittest.main()
