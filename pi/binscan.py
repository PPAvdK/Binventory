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

De Pi stuurt elke code ongewijzigd door; de site haalt het productnummer en de
houdbaarheidsdatum eruit. Nieuwe soorten codes vragen dus geen update van de Pi.

Testen zonder scanner:  python3 binscan.py --stdin
"""

import argparse
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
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
CAMERA = os.environ.get("CAMERA", "auto")              # auto, uit, of een apparaat zoals /dev/video0
PHOTO_DIR = Path(os.environ.get("PHOTO_DIR", str(HERE / "photos")))

CMD_PREFIX = "BINSCAN-"


def product_key(code):
    """Productnummer uit een streepjescode, QR-code of DataMatrix. Alleen om dubbele
    scans te herkennen en foto's te benoemen; de site doet het echte uitlezen."""
    code = re.sub(r"^\][A-Za-z]\d", "", code.strip()).lstrip("\x1d")
    if re.fullmatch(r"\d{6,14}", code):
        gtin = code
    else:
        m = re.search(r"/(?:01|gtin)/(\d{8,14})(?:[/?#]|$)", code, re.I) or re.match(r"\(?01\)?(\d{14})", code)
        if not m:
            return code
        gtin = m.group(1)
    if len(gtin) == 14 and gtin.startswith("000000"):
        return gtin[6:]
    if len(gtin) == 14 and gtin.startswith("0"):
        return gtin[1:]
    return gtin.zfill(13) if len(gtin) == 12 else gtin


# ── Feedback (buzzer) ────────────────────────────────────────────────────
class Feedback:
    """Piepjes via een buzzer op een GPIO-pin. Zonder buzzer: alleen loggen."""

    PATTERNS = {
        "ok": [0.08],                       # 1 kort: verwerkt
        "list": [0.08, 0.08],               # 2 kort: op de boodschappenlijst gezet
        "mode_in": [0.05, 0.05, 0.05],      # 3 heel kort: stand bijvullen
        "mode_out": [0.25],                 # 1 lang: stand gebruikt
        "mode_op": [0.05, 0.25],            # kort-lang: stand op
        "undo": [0.3, 0.08],                # lang-kort: ongedaan gemaakt
        "queued": [0.08, 0.3],              # kort-lang: geen internet, bewaard voor later
        "unknown": [0.08, 0.08, 0.4],       # kort-kort-lang: geteld, maar naam onbekend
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
            time.sleep(0.1)


# ── API + offline wachtrij ───────────────────────────────────────────────
class ApiError(Exception):
    """De site begrijpt deze scan niet; opnieuw proberen helpt niet."""


class Unavailable(Exception):
    """Geen internet, site niet bereikbaar of instelling fout: bewaren en later opnieuw."""


class Inventory:
    def __init__(self, base_url, key, queue_file, on_sent=None):
        self.base = base_url
        self.key = key
        self.queue_file = queue_file
        self.on_sent = on_sent or (lambda body, result: None)
        self.lock = threading.Lock()
        self.queue = self._load_queue()

    def _load_queue(self):
        try:
            return json.loads(self.queue_file.read_text())
        except FileNotFoundError:
            return []
        except ValueError:
            log.error("Wachtrijbestand is beschadigd, opzij gezet")
            self.queue_file.replace(self.queue_file.with_suffix(".kapot"))
            return []

    def _save_queue(self):
        tmp = self.queue_file.with_suffix(".tmp")
        with open(tmp, "w") as f:
            json.dump(self.queue, f)
            f.flush()
            os.fsync(f.fileno())  # overleeft het uittrekken van de stekker
        tmp.replace(self.queue_file)

    def request(self, path, data, content_type):
        req = urllib.request.Request(
            f"{self.base}{path}", data=data, method="POST",
            headers={"Content-Type": content_type, "x-inventory-key": self.key, "User-Agent": "BinScan-Pi/2.0"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            try:
                msg = json.loads(e.read().decode()).get("error", "")
            except Exception:
                msg = ""
            msg = f"HTTP {e.code} {msg}".strip()
            raise ApiError(msg) if e.code == 400 else Unavailable(msg)
        except (OSError, ValueError) as e:  # geen verbinding, time-out of geen JSON
            raise Unavailable(str(e))

    def post(self, body):
        body = {**body, "source": "pi"}
        return self.request("/api/inventory", json.dumps(body).encode(), "application/json")

    def upload_photo(self, key, data):
        return self.request(f"/api/photo?barcode={urllib.parse.quote(key)}", data, "image/jpeg")

    def send(self, body):
        """Verstuurt direct, of bewaart de scan als dat niet lukt. Geeft het resultaat of None.

        Elke scan staat eerst in de wachtrij en heeft een eigen id. Valt de verbinding
        halverwege weg, dan telt de site hem ook na opnieuw versturen maar één keer."""
        with self.lock:
            self.queue.append(body)
            self._save_queue()
            return self._flush_locked(body["id"])

    def drop(self, scan_id):
        """Haalt een nog niet verstuurde scan uit de wachtrij."""
        with self.lock:
            before = len(self.queue)
            self.queue = [b for b in self.queue if b["id"] != scan_id]
            self._save_queue()
            return len(self.queue) < before

    def flush(self):
        with self.lock:
            self._flush_locked()

    def _flush_locked(self, want=None):
        while self.queue:
            body = self.queue[0]
            result = error = None
            try:
                result = self.post(body)
            except Unavailable as e:
                log.warning("Niet verstuurd (%s), %d scan(s) bewaard", e, len(self.queue))
                return None
            except ApiError as e:
                error = e
            self.queue.pop(0)
            self._save_queue()
            if body["id"] == want:
                if error:
                    raise error
                return result
            if error:
                log.error("Bewaarde scan geweigerd (%s): %s", error, body.get("code"))
            else:
                log.info("Bewaarde scan verstuurd: %s", describe(body, result))
                self.on_sent(body, result)
        return None


def describe(body, res):
    item = res.get("item") or {}
    what = {"in": "+1", "out": "−1", "set": "op 0", "undo": "ongedaan"}.get(body["action"], body["action"])
    text = f"{what} {item.get('name', '')}: voorraad {item.get('qty', 0)}"
    if item.get("nextExpiry"):
        text += f", eerste datum {item['nextExpiry']}"
    return text + {"added": " — op je lijst gezet 🛒", "closed": " — van je lijst afgevinkt",
                   "error": " — Todoist-fout"}.get(res.get("todoist"), "")


# ── Camera (optioneel): foto van onbekende producten ─────────────────────
class Camera:
    """Maakt bij een product dat de Pi nog niet kent direct een kleine foto. Alleen als
    de site het product ook niet kent wordt de foto verstuurd, anders verdwijnt hij."""

    def __init__(self, setting):
        self.cmd = self._command(setting)
        self.known = set()
        self.lock = threading.Lock()

    @staticmethod
    def _command(setting):
        if setting.lower() in ("uit", "off", "0", ""):
            return None
        if setting.startswith("/dev/"):
            if shutil.which("fswebcam"):
                return ["fswebcam", "-q", "-d", setting, "-r", "640x480", "-S", "5", "--no-banner", "--jpeg", "50"]
            log.warning("Voor een USB-camera is fswebcam nodig: sudo apt install fswebcam")
            return None
        exe = shutil.which("rpicam-still") or shutil.which("libcamera-still")
        if not exe:
            return None
        try:
            out = subprocess.run([exe, "--list-cameras"], capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.TimeoutExpired):
            return None
        if not re.search(r"^\s*\d+ :", out.stdout + out.stderr, re.M):
            return None
        return [exe, "-n", "-t", "400", "--width", "640", "--height", "480", "-q", "50", "-o"]

    def capture(self, key):
        """Start een foto op de achtergrond. Geeft de thread, of None als het niet nodig is."""
        if not self.cmd or key in self.known or not re.fullmatch(r"\d+", key):
            return None
        t = threading.Thread(target=self._capture, args=(PHOTO_DIR / f"{key}.jpg",), daemon=True)
        t.start()
        return t

    def _capture(self, path):
        with self.lock:
            try:
                PHOTO_DIR.mkdir(exist_ok=True)
                tmp = path.with_suffix(".tmp")
                subprocess.run([*self.cmd, str(tmp)], check=True, capture_output=True, timeout=15)
                tmp.replace(path)
            except (OSError, subprocess.SubprocessError) as e:
                log.warning("Foto maken mislukt: %s", e)

    def settle(self, inv, key, item, thread=None):
        """Verstuurt of verwijdert de foto, nu bekend is of de site het product kent."""
        if thread:
            thread.join(20)
        path = PHOTO_DIR / f"{key}.jpg"
        if not item.get("unknown"):
            self.known.add(key)
            path.unlink(missing_ok=True)
            return
        if not path.exists():
            return
        try:
            inv.upload_photo(key, path.read_bytes())
            path.unlink(missing_ok=True)
            self.known.add(key)
            log.info("Foto van onbekend product verstuurd")
        except ApiError as e:
            log.warning("Foto geweigerd: %s", e)
            path.unlink(missing_ok=True)
        except Unavailable:
            pass  # blijft staan voor de volgende keer

    def retry(self, inv):
        """Foto's die zijn blijven liggen nog eens versturen, zodra de scans binnen zijn."""
        if self.cmd and not inv.queue and PHOTO_DIR.exists():
            for path in PHOTO_DIR.glob("*.jpg"):
                if time.time() - path.stat().st_mtime > 60:
                    self.settle(inv, path.stem, {"unknown": True})


# ── Scanlogica ───────────────────────────────────────────────────────────
class BinScan:
    def __init__(self, inventory, feedback, camera):
        self.inv = inventory
        self.fb = feedback
        self.camera = camera
        self.mode = "out"
        self.mode_since = time.monotonic()
        self.last_key = None
        self.last_time = float("-inf")
        self.last_id = None  # om ongedaan te kunnen maken

    def set_mode(self, mode):
        self.mode = mode
        self.mode_since = time.monotonic()
        labels = {"out": "GEBRUIKT (−1)", "in": "BIJVULLEN (+1)", "op": "OP (volgende scan naar 0)"}
        log.info("Stand: %s", labels[mode])
        self.fb.play({"out": "mode_out", "in": "mode_in", "op": "mode_op"}[mode])

    def handle(self, code):
        code = code.strip()
        if not code:
            return
        now = time.monotonic()
        if self.mode != "out" and now - self.mode_since > MODE_TIMEOUT:
            log.info("Stand terug naar GEBRUIKT (geen scans)")
            self.mode = "out"

        if code.upper().startswith(CMD_PREFIX):
            self.command(code.upper()[len(CMD_PREFIX):])
            return

        # Vergelijk op productnummer: op één pak kunnen een streepjescode én een QR-code staan.
        key = product_key(code)
        if key == self.last_key and now - self.last_time < DUPLICATE_SECONDS:
            log.info("Dubbele scan genegeerd: %s", key)
            self.last_time = now
            return
        self.last_key, self.last_time = key, now

        body = {"id": str(uuid.uuid4()), "code": code, "action": self.mode}
        if self.mode == "op":
            body.update(action="set", qty=0)
            self.mode = "out"  # OP geldt voor één scan
        self.mode_since = now

        photo = self.camera.capture(key)
        try:
            res = self.inv.send(body)
        except ApiError as e:
            log.error("Scan geweigerd (%s): %s", e, code)
            self.fb.play("error")
            return
        self.last_id = body["id"]
        if res is None:
            self.fb.play("queued")
            return

        log.info(describe(body, res))
        item = res.get("item") or {}
        self.fb.play("list" if res.get("todoist") == "added" else "unknown" if item.get("unknown") else "ok")
        threading.Thread(target=self.camera.settle, args=(self.inv, key, item, photo), daemon=True).start()

    def command(self, cmd):
        modes = {"UIT": "out", "OUT": "out", "IN": "in", "OP": "op"}
        if cmd in modes:
            self.set_mode(modes[cmd])
        elif cmd == "UNDO":
            self.undo()
        else:
            log.warning("Onbekende bedieningscode: %s", cmd)
            self.fb.play("error")

    def undo(self):
        scan_id, self.last_id = self.last_id, None
        self.last_key = None  # daarna mag hetzelfde product meteen opnieuw
        if not scan_id:
            log.info("Niets om ongedaan te maken")
            self.fb.play("error")
            return
        if self.inv.drop(scan_id):
            log.info("Laatste (nog niet verstuurde) scan geschrapt")
            self.fb.play("undo")
            return
        try:
            res = self.inv.send({"id": str(uuid.uuid4()), "action": "undo", "undoId": scan_id})
            log.info("Laatste scan ongedaan gemaakt" if res else "Ongedaan maken volgt zodra er internet is")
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
        if {ecodes.KEY_ENTER, ecodes.KEY_1, ecodes.KEY_A} <= set(keys):
            candidates.append(dev)
    if not candidates:
        raise RuntimeError("Geen scanner gevonden. Is hij aangesloten? Of stel SCANNER_DEVICE in.")
    hints = ("scan", "barcode", "symbol", "honeywell", "netum", "eyoyo", "inateck", "zebra", "datalogic")
    for dev in candidates:
        if any(h in dev.name.lower() for h in hints):
            return dev
    return candidates[0]


# Toetsen volgens de Amerikaanse indeling, de standaard van bijna elke scanner: (gewoon, met shift)
US_KEYS = {
    **{c: (c.lower(), c) for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ"},
    **{d: (d, s) for d, s in zip("1234567890", "!@#$%^&*()")},
    **{f"KP{d}": (d, d) for d in "0123456789"},
    "MINUS": ("-", "_"), "EQUAL": ("=", "+"), "LEFTBRACE": ("[", "{"), "RIGHTBRACE": ("]", "}"),
    "BACKSLASH": ("\\", "|"), "SEMICOLON": (";", ":"), "APOSTROPHE": ("'", '"'), "GRAVE": ("`", "~"),
    "COMMA": (",", "<"), "DOT": (".", ">"), "SLASH": ("/", "?"), "SPACE": (" ", " "),
    "KPMINUS": ("-", "-"), "KPPLUS": ("+", "+"), "KPDOT": (".", "."), "KPSLASH": ("/", "/"), "KPASTERISK": ("*", "*"),
}


class KeyDecoder:
    """Maakt van losse toetsaanslagen weer een complete code (alles tot Enter)."""

    def __init__(self):
        self.buf = []
        self.held = set()

    def feed(self, key, down):
        """key = naam zonder KEY_, down = ingedrukt. Geeft de code terug zodra die compleet is."""
        if key in ("LEFTSHIFT", "RIGHTSHIFT", "LEFTCTRL", "RIGHTCTRL"):
            (self.held.add if down else self.held.discard)(key)
            return None
        if not down:
            return None
        if key in ("ENTER", "KPENTER"):
            code, self.buf = "".join(self.buf), []
            return code or None
        if (key == "RIGHTBRACE" and self.held & {"LEFTCTRL", "RIGHTCTRL"}) or key == "F8":
            self.buf.append("\x1d")  # scheidingsteken in GS1-codes
        elif key in US_KEYS:
            self.buf.append(US_KEYS[key][bool(self.held & {"LEFTSHIFT", "RIGHTSHIFT"})])
        return None


def scanner_codes():
    """Levert complete codes op. Herverbindt als de scanner losraakt."""
    from evdev import ecodes

    names = {getattr(ecodes, f"KEY_{n}"): n for n in
             [*US_KEYS, "ENTER", "KPENTER", "LEFTSHIFT", "RIGHTSHIFT", "LEFTCTRL", "RIGHTCTRL", "F8"]}
    while True:
        try:
            dev = find_scanner()
            dev.grab()  # alleen dit script krijgt de invoer
            log.info("Scanner verbonden: %s (%s)", dev.name, dev.path)
            decoder = KeyDecoder()
            for event in dev.read_loop():
                if event.type == ecodes.EV_KEY and event.code in names and event.value in (0, 1):
                    code = decoder.feed(names[event.code], event.value == 1)
                    if code:
                        yield code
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
    camera = Camera(CAMERA)
    log.info("Camera: %s", camera.cmd[0] if camera.cmd else "geen")
    if camera.cmd:
        inv.on_sent = lambda body, res: camera.settle(inv, product_key(body.get("code", "")), res.get("item") or {})
    app = BinScan(inv, Feedback(BUZZER_PIN), camera)

    def flusher():
        while True:
            time.sleep(60)
            try:
                if inv.queue:
                    inv.flush()
                camera.retry(inv)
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
