#!/usr/bin/env python3
"""
BinScan voor de Raspberry Pi.

Leest barcodes van een USB-scanner (die zich als toetsenbord gedraagt) en
werkt de voorraad bij via /api/inventory op je Netlify-site. De site zet een
product automatisch op je Todoist-lijst zodra de voorraad onder het minimum
komt.

Standen (wissel door een bedieningscode te scannen, zie /codes.html):
  BINSCAN-UIT   gebruikt  -> elke scan = 1 minder (standaard)
  BINSCAN-IN    bijvullen -> elke scan = 1 meer
  BINSCAN-OP    volgende scan: voorraad op 0 (komt direct op de lijst)
  BINSCAN-UNDO  laatste scan ongedaan maken

Testen zonder scanner:  python3 binscan.py --stdin
"""

import argparse
import json
import logging
import os
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
log = logging.getLogger("binscan")


# ── Configuratie ─────────────────────────────────────────────────────────
def load_env_file(path):
    """Simpele .env-lezer (KEY=waarde), zodat je het script ook handmatig kunt starten."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env_file(HERE / ".env")

SITE_URL = os.environ.get("BINSCAN_URL", "").rstrip("/")
INVENTORY_KEY = os.environ.get("INVENTORY_KEY", "")
SCANNER_DEVICE = os.environ.get("SCANNER_DEVICE", "")  # bv. /dev/input/by-id/usb-...-event-kbd
BUZZER_PIN = os.environ.get("BUZZER_PIN", "")          # bv. 17 (GPIO-nummer), leeg = geen buzzer
MODE_TIMEOUT = int(os.environ.get("MODE_TIMEOUT", "300"))      # sec. tot terug naar GEBRUIKT
DUPLICATE_SECONDS = float(os.environ.get("DUPLICATE_SECONDS", "2"))
QUEUE_FILE = Path(os.environ.get("QUEUE_FILE", str(HERE / "queue.json")))

CMD_PREFIX = "BINSCAN-"


# ── Feedback (buzzer) ────────────────────────────────────────────────────
class Feedback:
    """Piepjes via een buzzer op een GPIO-pin. Zonder buzzer: alleen loggen."""

    PATTERNS = {
        "ok": [0.08],                       # 1 kort: verwerkt
        "list": [0.08, 0.08],               # 2 kort: op de boodschappenlijst gezet
        "mode_in": [0.05, 0.05, 0.05],      # 3 heel kort: stand bijvullen
        "mode_out": [0.25],                 # 1 lang: stand gebruikt
        "mode_op": [0.05, 0.25],            # kort-lang: stand op
        "undo": [0.25, 0.05],               # lang-kort: ongedaan gemaakt
        "queued": [0.08, 0.3],              # kort-lang: geen internet, bewaard voor later
        "error": [0.4, 0.4, 0.4],           # 3 lang: fout
    }

    def __init__(self, pin):
        self.buzzer = None
        if pin:
            try:
                from gpiozero import Buzzer
                self.buzzer = Buzzer(int(pin))
            except Exception as e:  # geen GPIO (bijv. op je laptop) of verkeerde pin
                log.warning("Buzzer niet beschikbaar: %s", e)

    def play(self, name):
        log.debug("piep: %s", name)
        if not self.buzzer:
            return
        threading.Thread(target=self._play, args=(self.PATTERNS[name],), daemon=True).start()

    def _play(self, pattern):
        for on in pattern:
            self.buzzer.on()
            time.sleep(on)
            self.buzzer.off()
            time.sleep(0.08)


# ── API + offline wachtrij ───────────────────────────────────────────────
class ApiError(Exception):
    pass


class Inventory:
    def __init__(self, base_url, key, queue_file):
        self.url = f"{base_url}/api/inventory"
        self.key = key
        self.queue_file = queue_file
        self.lock = threading.Lock()
        self.queue = self._load_queue()

    def _load_queue(self):
        try:
            return json.loads(self.queue_file.read_text())
        except (FileNotFoundError, ValueError):
            return []

    def _save_queue(self):
        tmp = self.queue_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.queue))
        tmp.replace(self.queue_file)

    def post(self, body):
        data = json.dumps({**body, "source": "pi"}).encode()
        req = urllib.request.Request(
            self.url,
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "x-inventory-key": self.key,
                "User-Agent": "BinScan-Pi/1.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                return json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read().decode()).get("error", "")
            except Exception:
                msg = ""
            # 4xx = verzoek klopt niet (wordt niet beter door opnieuw te proberen)
            raise ApiError(f"HTTP {e.code} {msg}".strip()) if 400 <= e.code < 500 else ConnectionError(f"HTTP {e.code}")
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            raise ConnectionError(str(e))

    def send(self, body):
        """Verstuurt direct; lukt dat niet door netwerkproblemen, dan in de wachtrij.
        Geeft (resultaat, 'sent'|'queued') terug."""
        with self.lock:
            self._flush_locked()
            if not self.queue:
                try:
                    return self.post(body), "sent"
                except ConnectionError as e:
                    log.warning("Geen verbinding (%s), scan bewaard voor later", e)
            self.queue.append({**body, "queued_at": time.time()})
            self._save_queue()
            return None, "queued"

    def drop_last_queued(self):
        with self.lock:
            if self.queue:
                item = self.queue.pop()
                self._save_queue()
                return item
            return None

    def flush(self):
        with self.lock:
            self._flush_locked()

    def _flush_locked(self):
        changed = False
        while self.queue:
            body = {k: v for k, v in self.queue[0].items() if k != "queued_at"}
            try:
                res = self.post(body)
                log.info("Wachtrij verstuurd: %s -> %s", res.get("item", {}).get("name"), res.get("item", {}).get("qty"))
            except ConnectionError:
                break
            except ApiError as e:
                log.error("Wachtrij-item geweigerd (%s): %s", e, body)
            self.queue.pop(0)
            changed = True
        if changed:
            self._save_queue()


# ── Scanlogica ───────────────────────────────────────────────────────────
class BinScan:
    def __init__(self, inventory, feedback):
        self.inv = inventory
        self.fb = feedback
        self.mode = "out"
        self.mode_since = time.time()
        self.last_code = None
        self.last_time = 0.0
        self.last_action = None  # om ongedaan te kunnen maken

    def _check_mode_timeout(self):
        if self.mode != "out" and time.time() - self.mode_since > MODE_TIMEOUT:
            log.info("Stand terug naar GEBRUIKT (geen scans)")
            self.mode = "out"

    def set_mode(self, mode):
        self.mode = mode
        self.mode_since = time.time()
        labels = {"out": "GEBRUIKT (−1)", "in": "BIJVULLEN (+1)", "op": "OP (volgende scan naar 0)"}
        log.info("Stand: %s", labels[mode])
        self.fb.play({"out": "mode_out", "in": "mode_in", "op": "mode_op"}[mode])

    def handle(self, code):
        code = code.strip()
        if not code:
            return
        self._check_mode_timeout()

        upper = code.upper()
        if upper.startswith(CMD_PREFIX):
            cmd = upper[len(CMD_PREFIX):]
            if cmd in ("UIT", "OUT"):
                self.set_mode("out")
            elif cmd == "IN":
                self.set_mode("in")
            elif cmd == "OP":
                self.set_mode("op")
            elif cmd == "UNDO":
                self.undo()
            else:
                log.warning("Onbekende bedieningscode: %s", code)
                self.fb.play("error")
            return

        now = time.time()
        if code == self.last_code and now - self.last_time < DUPLICATE_SECONDS:
            log.info("Dubbele scan genegeerd: %s", code)
            return
        self.last_code, self.last_time = code, now

        if self.mode == "op":
            body = {"barcode": code, "action": "set", "qty": 0}
            self.mode = "out"  # OP geldt voor één scan
        else:
            body = {"barcode": code, "action": self.mode}
        self.mode_since = now

        try:
            res, how = self.inv.send(body)
        except ApiError as e:
            log.error("Scan %s geweigerd: %s", code, e)
            self.fb.play("error")
            return

        if how == "queued":
            self.last_action = {"queued": True, "barcode": code}
            self.fb.play("queued")
            return

        item = res["item"]
        self.last_action = {
            "barcode": code,
            "created": res.get("created", False),
            "prev_qty": res.get("prevQty"),
        }

        todo = {"added": " — op je lijst gezet 🛒", "closed": " — van je lijst afgevinkt", "error": " — Todoist-fout"}.get(res.get("todoist"), "")
        what = {"in": "+1", "out": "−1", "set": "op 0"}[body["action"]]
        log.info("%s %s: voorraad %s%s", what, item["name"], item["qty"], todo)
        self.fb.play("list" if res.get("todoist") == "added" else ("error" if item.get("unknown") else "ok"))

    def undo(self):
        last = self.last_action
        self.last_action = None
        if not last:
            log.info("Niets om ongedaan te maken")
            self.fb.play("error")
            return
        if last.get("queued"):
            dropped = self.inv.drop_last_queued()
            log.info("Laatste (nog niet verstuurde) scan geschrapt: %s", dropped and dropped.get("barcode"))
            self.fb.play("undo")
            return
        if last.get("created"):
            body = {"barcode": last["barcode"], "action": "delete"}
        elif last.get("prev_qty") is not None:
            body = {"barcode": last["barcode"], "action": "set", "qty": last["prev_qty"]}
        else:
            log.info("Kan deze scan niet ongedaan maken")
            self.fb.play("error")
            return
        try:
            res, _ = self.inv.send(body)
            log.info("Ongedaan gemaakt: %s", (res or {}).get("item", {}).get("name", last["barcode"]))
            self.fb.play("undo")
        except ApiError as e:
            log.error("Ongedaan maken mislukt: %s", e)
            self.fb.play("error")


# ── Invoer: scanner (evdev) of stdin ─────────────────────────────────────
def find_scanner():
    import evdev
    from evdev import ecodes

    if SCANNER_DEVICE:
        return evdev.InputDevice(SCANNER_DEVICE)

    candidates = []
    for path in evdev.list_devices():
        dev = evdev.InputDevice(path)
        keys = dev.capabilities().get(ecodes.EV_KEY, [])
        if ecodes.KEY_ENTER in keys and ecodes.KEY_1 in keys:
            candidates.append(dev)
    if not candidates:
        raise RuntimeError("Geen scanner gevonden. Is hij aangesloten? Of stel SCANNER_DEVICE in.")
    hints = ("scan", "barcode", "symbol", "honeywell", "netum", "eyoyo", "inateck", "zebra", "datalogic")
    for dev in candidates:
        if any(h in dev.name.lower() for h in hints):
            return dev
    return candidates[0]


def scanner_codes():
    """Levert complete barcodes op (alles tot Enter). Herverbindt als de scanner losraakt."""
    from evdev import categorize, ecodes

    keymap = {getattr(ecodes, f"KEY_{c}"): c for c in "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"}
    keymap.update({getattr(ecodes, f"KEY_KP{d}"): d for d in "0123456789"})
    keymap[ecodes.KEY_MINUS] = "-"
    keymap[ecodes.KEY_KPMINUS] = "-"
    keymap[ecodes.KEY_DOT] = "."
    keymap[ecodes.KEY_SLASH] = "/"
    enter = {ecodes.KEY_ENTER, ecodes.KEY_KPENTER}

    while True:
        try:
            dev = find_scanner()
            dev.grab()  # alleen dit script krijgt de invoer
            log.info("Scanner verbonden: %s (%s)", dev.name, dev.path)
            buf = []
            for event in dev.read_loop():
                if event.type != ecodes.EV_KEY:
                    continue
                key = categorize(event)
                if key.keystate != key.key_down:
                    continue
                if event.code in enter:
                    if buf:
                        yield "".join(buf)
                    buf = []
                elif event.code in keymap:
                    buf.append(keymap[event.code])
        except (OSError, RuntimeError) as e:
            log.warning("Scanner niet beschikbaar (%s), opnieuw proberen over 5 s", e)
            time.sleep(5)


def stdin_codes():
    print("Typ een barcode + Enter (Ctrl+D om te stoppen):", file=sys.stderr)
    for line in sys.stdin:
        yield line.strip()


# ── Main ─────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="BinScan scanner voor de Raspberry Pi")
    ap.add_argument("--stdin", action="store_true", help="lees barcodes van het toetsenbord (testen)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()

    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        datefmt="%H:%M:%S",
    )

    if not SITE_URL or not INVENTORY_KEY:
        log.error("Stel BINSCAN_URL en INVENTORY_KEY in (zie binscan.env.example)")
        sys.exit(1)

    inv = Inventory(SITE_URL, INVENTORY_KEY, QUEUE_FILE)
    app = BinScan(inv, Feedback(BUZZER_PIN))

    def flusher():
        while True:
            time.sleep(60)
            try:
                inv.flush()
            except Exception as e:
                log.warning("Wachtrij versturen mislukt: %s", e)

    threading.Thread(target=flusher, daemon=True).start()
    if inv.queue:
        log.info("%d scan(s) in de wachtrij, worden verstuurd zodra er internet is", len(inv.queue))

    source = stdin_codes() if args.stdin else scanner_codes()
    log.info("BinScan gestart — stand GEBRUIKT. Site: %s", SITE_URL)
    for code in source:
        try:
            app.handle(code)
        except Exception:
            log.exception("Fout bij verwerken van %s", code)
            app.fb.play("error")


if __name__ == "__main__":
    main()
