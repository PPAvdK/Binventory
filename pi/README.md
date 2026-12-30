# BinScan op de Raspberry Pi

Hang een barcodescanner aan een Raspberry Pi. Je houdt de verpakking eronder als je iets opmaakt, en de voorraad gaat in de cloud één omlaag. Zakt een product onder het minimum, dan zet BinScan het vanzelf op je Todoist-boodschappenlijst. Vul je het weer aan, dan wordt het daar ook weer afgevinkt. Gewone barcodes werken, en ook de nieuwe QR- en DataMatrix-codes (GS1) waar de houdbaarheidsdatum in kan staan.

```
scanner ──USB──► Pi (binscan.py) ──internet──► Netlify /api/inventory ──► Todoist
                                                    │
                                     voorraad.html (telefoon/laptop)
```

- **Voorraad** staat in Netlify Blobs: opslag die bij je Netlify-site hoort. Er is geen extra account voor nodig.
- **voorraad.html** is de pagina waar je aantallen bekijkt en aanpast en per product het minimum instelt.
- **codes.html** heeft bedieningscodes om af te drukken, waarmee je de stand van de scanner wisselt.
- **Zonder internet** bewaart de Pi je scans en verstuurt ze later.

---

## 1. Netlify instellen (eenmalig)

Ga in Netlify naar **Site configuration → Environment variables** en voeg toe:

| Variabele | Waarde |
|---|---|
| `INVENTORY_KEY` | Een lange geheime sleutel die je zelf verzint, bijv. uit een wachtwoordmanager. De Pi en de voorraadpagina gebruiken deze. |
| `TODOIST_TOKEN` | Je Todoist API-token: Todoist → Instellingen → Integraties → Ontwikkelaar. |
| `TODOIST_PROJECT_ID` | *(optioneel)* Zonder deze variabele kiest BinScan zelf een project met een naam als "Binventory" of "Boodschappen". Wil je een ander project, vul dan het id in. Het id vind je zo: open het project in Todoist in de browser: het id is het laatste stuk van de URL, bijv. `…/project/boodschappen-6Jf8VQXxpwv56VQ7` → `6Jf8VQXxpwv56VQ7`. |

Daarna opnieuw deployen. Ga naar `https://jouw-site.netlify.app/voorraad.html` en vul je sleutel in.

## 2. Raspberry Pi klaarmaken

1. Zet **Raspberry Pi OS Lite** op de SD-kaart met *Raspberry Pi Imager*. Vul via het tandwiel meteen je **wifi**, een **gebruikersnaam** en **SSH** in.
2. Sluit de scanner aan (bij een Pi Zero via de OTG-adapter) en zet de Pi aan.
3. Log in vanaf je computer: `ssh jouwnaam@raspberrypi.local`
4. Installeer BinScan:

```bash
sudo apt-get install -y git
git clone https://github.com/PPAvdK/Binventory.git
cd Binventory/pi
./install.sh          # maakt .env aan
nano .env             # vul BINSCAN_URL en INVENTORY_KEY in
./install.sh          # installeert en start de service
```

   Is je repository privé? Dan vraagt `git clone` om in te loggen. Gebruik als wachtwoord een *personal access token* van GitHub (Settings → Developer settings → Fine-grained tokens, alleen leesrechten op deze repo).

5. Kijk mee terwijl je scant: `journalctl -u binscan -f`

De service start vanzelf op na elke herstart van de Pi.

**Eerst testen zonder scanner?** Typ de barcodes dan zelf in:

```bash
python3 binscan.py --stdin
```

## 3. Gebruik

| Scan | Wat er gebeurt |
|---|---|
| Een product (stand **GEBRUIKT**, standaard) | Voorraad −1. Komt hij onder het minimum, dan gaat het product op je lijst. |
| `BINSCAN-IN`, daarna producten | Stand **BIJVULLEN**: elke scan +1. Handig bij het uitpakken van boodschappen. Na 5 minuten zonder scans gaat hij vanzelf terug naar GEBRUIKT. |
| `BINSCAN-OP`, daarna een product | Voorraad op 0, en het product gaat direct op de lijst. |
| `BINSCAN-UIT` | Terug naar GEBRUIKT. |
| `BINSCAN-UNDO` | De laatste scan ongedaan maken. |

Druk de codes af via `https://jouw-site.netlify.app/codes.html` en plak ze bij de scanner.

**Minimum:** standaard 1. Het product gaat dus op de lijst zodra het op is. Wil je altijd een reserve in huis, zet het minimum dan op 2. Bij minimum 0 komt het product nooit automatisch op de lijst. Je stelt dit per product in op `voorraad.html`.

**Onbekende producten** krijgen de naam "Onbekend product (barcode)" en komen gemarkeerd in de lijst te staan. Klik op de naam in `voorraad.html` om hem te wijzigen. Weet je niet meer wat het was? Voeg met **📷 foto** een kleine foto toe. Zodra het product een naam heeft, wordt de foto verwijderd.

**Houdbaarheid:** staat de datum in de QR-code, dan wordt hij vanzelf opgeslagen. Een gewone barcode bevat geen datum; klik dan op **+ datum** in `voorraad.html`. Bij gebruik gaat BinScan ervan uit dat je de oudste verpakking eerst pakt. Elke ochtend kijkt BinScan wat bijna over de datum is en zet dat op je Todoist-lijst.

## 4. Buzzer (optioneel)

Wil je horen wat er gebeurde? Sluit een **actieve piëzo-buzzer** aan: de + op **GPIO17** (pin 11) en de − op **GND** (pin 9). Zet daarna `BUZZER_PIN=17` in `.env` en herstart met `sudo systemctl restart binscan`.

| Geluid | Betekenis |
|---|---|
| 1× kort | Verwerkt |
| 2× kort | Op je boodschappenlijst gezet |
| 3× heel kort | Stand BIJVULLEN |
| 1× lang | Stand GEBRUIKT |
| kort-lang | Geen internet, scan bewaard voor later |
| lang-kort | Ongedaan gemaakt |
| kort-kort-lang | Opgeslagen, maar het product heeft nog geen naam |
| 3× lang | Fout, niet opgeslagen |

## 5. Camera (optioneel)

Een camera op de Pi maakt zelf een kleine foto van een onbekend product. Dat heeft alleen zin als de Pi bij de scanner staat. Met je telefoon een foto toevoegen via `voorraad.html` kan altijd.

- **Raspberry Pi-camera:** aansluiten is genoeg (`CAMERA=auto`).
- **USB-camera:** `sudo apt-get install -y fswebcam` en zet `CAMERA=/dev/video0` in `.env`.

## 6. Scanner-instellingen

Koop een **2D-scanner** (imager). Een 1D- of laserscanner leest geen QR-codes.


De meeste scanners werken meteen. Werkt het niet, kijk dan in de handleiding van de scanner. Daar staan instelcodes in om deze opties aan te zetten:

- **USB HID / toetsenbord-modus** (meestal de standaard)
- **Enter (CR) als suffix** na elke barcode
- **Toetsenbordindeling US**
- **Auto-sense / presentation mode**: scant vanzelf zonder knop
- **QR en DataMatrix** aan
- **Same-code delay** van een paar seconden, zodat een product dat blijft liggen niet steeds opnieuw telt. BinScan negeert zelf ook dezelfde code binnen 2 seconden.

## Problemen oplossen

| Probleem | Oplossing |
|---|---|
| `Geen scanner gevonden` | `ls -l /dev/input/by-id/` en zet het juiste pad (eindigt op `-event-kbd`) in `SCANNER_DEVICE`. |
| `Permission denied` op `/dev/input` | Herstart de Pi na de installatie, want de groepsrechten gelden pas na opnieuw inloggen. |
| `HTTP 401 Ongeldige sleutel` | `INVENTORY_KEY` in `.env` is niet gelijk aan die in Netlify. |
| `INVENTORY_KEY is niet ingesteld` | Voeg de variabele toe in Netlify en deploy opnieuw. |
| Niets op de Todoist-lijst | Controleer `TODOIST_TOKEN` en of je een project hebt met een naam als "Binventory" of "Boodschappen" (of stel `TODOIST_PROJECT_ID` in). De voorraadpagina toont een waarschuwing als ze ontbreken. |
| Rare tekens in plaats van cijfers | Zet de scanner op toetsenbordindeling US. |
