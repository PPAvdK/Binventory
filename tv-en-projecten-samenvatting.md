# Samenvatting: Samsung-tv + projectenlijst

*Gemaakt op 20 december 2026. Open dit bestand in een lokale Claude Code-sessie op je pc en zeg: "Lees dit bestand en ga verder bij 'Volgende stap'."*

---

## 1. Waar we nu staan (tv-project)

### Gegevens
| Wat | Waarde |
|---|---|
| Tv | Samsung **UE50DU7150KXXN** (DU7100 Crystal UHD, 2024, Tizen, nieuwe One UI-interface) |
| Softwareversie tv | T-KSU2EDDEUC-0090-2130.0 |
| Pc | **DESKTOP-BCI220B**, Windows, met een kabel aan de router |
| IP-adres pc | **192.168.2.31** (de Ethernet-adapter; *niet* 172.18.16.1, dat is een virtuele Hyper-V-adapter) |
| Router / gateway | 192.168.2.254 |
| Afstandsbediening | Samsung Smart Remote met 123-knop, zonder cijfertoetsen |

### Al gedaan ✅
1. **Developer Mode staat aan op de tv.**
   - Op deze tv werkt 12345 *niet* direct in het Apps-scherm. Wat wel werkt: **Apps-tabblad → helemaal naar beneden scrollen → App Settings → 123-knop → 1 2 3 4 5**.
   - ⚠️ *Niet* Support → Maintenance Mode gebruiken. Dat is een reparatiestand en heeft niets met Developer Mode te maken.
2. **Host PC IP = 192.168.2.31** is ingevuld op de tv.
3. **De tv is herstart** (aan/uit-knop ongeveer 5 seconden ingedrukt houden).

### Nog niet gelukt ❌
- **De Couch TV-installer werkt nog niet** ("hij doet niet"); de oorzaak is nog onbekend.
- **De cloudsessie kan niet bij de pc.** De map "Bureaublad" in Remote Control wordt niet gedeeld met cloudsessies. Mogelijke oorzaken: de Claude-app moet bijgewerkt worden, cloudsessies mogen geen opdrachten uitvoeren, of het Bureaublad is als map ongeschikt (gebruik dan bijvoorbeeld `C:\tv-project`).

### Volgende stap 👉
Een **lokale Claude Code-sessie op de pc** (die zit in hetzelfde netwerk als de tv):
1. Controleer of de tv bereikbaar is: `http://<tv-ip>:8001/api/v2/` (het IP van de tv staat op de tv onder Instellingen → Algemeen → Netwerk → Netwerkstatus en moet beginnen met 192.168.2.).
2. Download `couch-tv-samsung-setup.zip` van https://github.com/Seagey/couch-tv/releases (de nieuwste release, onder Assets).
3. Draai `Install on Windows.cmd` en lees de uitvoer en foutmeldingen mee.
4. Log in met je Samsung-account in de browser, en ga door tot je **"Signed in. You can close this tab"** ziet.
5. Optioneel: in **Couch TV Setup → Set up the helper**, zodat Couch TV vanzelf opent als de tv aangaat (de pc moet daarvoor aan blijven).

**Handige tv-instellingen:**
- Instellingen → Algemeen → Netwerk → Expertinstellingen → **Inschakelen met mobiel: Aan**
- Instellingen → Algemeen → Smart-functies → **Laatste app automatisch starten: Aan**

**Tip:** stel in de router een **vast IP-adres (DHCP-reservering)** in voor de pc (192.168.2.31). Anders klopt Developer Mode niet meer als het adres verandert.

### Wat je kunt verwachten van Couch TV op Samsung
- Samsung laat het startmenu niet vervangen. Couch TV wordt een **app die vanzelf opent** als de tv aangaat, zolang er thuis een pc met de Helper aanstaat.
- De Home-knop opent nog steeds het Samsung-menu. Met Terug kom je weer in Couch TV.
- Je hebt een gratis Samsung-account nodig. Het ondertekenen gebeurt met de tool Apps2Samsung (die zit in de installer).
- Documentatie: https://github.com/Seagey/couch-tv/blob/main/docs/SAMSUNG.md en https://couchtv.joshuaseage.com/works-on/samsung/

---

## 2. Projectenlijst (uit de Instagram-reels)

| # | Project | Wat het is | Niveau | Tijd | Opmerking |
|---|---|---|---|---|---|
| 1 | **Couch TV** | Eigen tv-startscherm: scènes die meegaan met tijd en weer, telefoon als afstandsbediening met AI | ⭐⭐ | een middag | 👉 **Hier ben je nu mee bezig.** Werkt op jouw DU7100. |
| 2 | **Bloatware van tv halen met Claude Code** (3 reels) | Reclame, tracking en overbodige apps uitschakelen en een schoon startscherm erop | ⭐⭐ | 1–2 uur | ⚠️ Alleen voor Android TV / Google TV, **niet voor Samsung** |
| 3 | **Wifi-check met Claude** | Uitzoeken wat je wifi vertraagt: kanalen, storing, routerinstellingen | ⭐ | een uur | Moet lokaal op de pc gebeuren |
| 4 | **Homedroid** | Oude Android-telefoon als thuisserver: Jellyfin, Immich, Home Assistant, USB-cloud, lokale AI | ⭐⭐⭐ | een weekend | Android 9 of nieuwer, minstens 6 GB geheugen, aan de lader. Tailscale voor toegang buitenshuis. |
| 5 | **PhoneBox** | Oude telefoon als bedieningspaneel voor je pc: statistieken, Claude-sessies, muziek, knoppen | ⭐ | een uur | Android 7 of nieuwer |
| 6 | **Creatieve Claude-skills** | Antialgorithm, Scrolltide (scrollende websites), Visualize (3D), Claude Shorts (tekenfilmpjes), Sprite Stacking | ⭐ | telkens een kwartier | Om tussendoor te proberen |
| 7 | **Persoonsgegevens laten verwijderen** | Claude zoekt databrokers en vult de verwijderformulieren in | ⭐ | een uur | In Nederland vooral via AVG-verwijderverzoeken |
| 8 | **Offline noodapps** | Kiwix (Wikipedia), PocketPal (AI), offline kaarten in Google Maps, offline Google Translate, Bitchat (Bluetooth) | ⭐ | 30 minuten | Snel afgevinkt |

### Voorgestelde volgorde
1. Couch TV afmaken (1)
2. Wifi-check (3), lokaal op de pc
3. Offline apps (8)
4. PhoneBox (5)
5. Homedroid (4)
6. Skills (6) en privacy (7), tussendoor
7. Bloatware (2), alleen als je een Android- of Google TV-apparaat krijgt

### Bronnen (reels)
- Databrokers: instagram.com/reel/Dg_OUEsCiIq
- Claude-skills: instagram.com/reel/Dg7kVGohINU
- Homedroid: instagram.com/reel/DgvZPFmT4V6
- Offline apps: instagram.com/reel/Dg8277WSfQm
- Tv-bloatware: instagram.com/reel/De3s5v3vIzE, instagram.com/reel/DfH3f6oAUwL, instagram.com/reel/DfBqA9oNVH4
- Couch TV: instagram.com/reel/DfoWhesE3qk
- PhoneBox: instagram.com/reel/Df2K6dSiOoK
- Wifi-check: instagram.com/reel/DhJTMyoIIZV

---

## 3. Achtergrond: manieren om een Samsung-tv te besturen of aan te passen
1. **Op afstand besturen:** de WebSocket-API op poort 8001/8002 (`samsungtvws` in Python, Home Assistant, SmartThings API). Daarmee stuur je toetsen en start je apps.
2. **Eigen apps:** Developer Mode, en dan installeren met Tizen Studio of Apps2Samsung (zoals Couch TV, Jellyfin en TizenTube).
3. **Firmware rooten** (SamyGO): alleen op oude modellen, en riskant. Niet doen op deze tv.
4. **Een kastje erbij:** een Raspberry Pi of Google TV-streamer via HDMI-CEC. Daarmee krijg je volledige vrijheid over de interface.
