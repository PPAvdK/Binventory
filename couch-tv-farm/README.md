# Couch TV: the farm

A household layer for [Couch TV](https://github.com/Seagey/couch-tv) (MIT) on a Samsung TV, made for 0.13.45.
It adds to a clean copy of Couch TV; nothing of Couch TV itself is kept here.

- 16 pixel farm plates, one for each season and part of the day (6, 12, 17 and 22 o'clock)
- pixel weather on the farm: rain, heavy rain, snow, fog, storm, clouds and strong wind
- a countdown to the next calendar event with `#tv` in its description
- an app order for each person
- after 15 minutes only the farm, the clocks, the countdown and the weather stay
- a quicker start when the computer is off

| File | What it does |
| --- | --- |
| `farm.js` | the layer itself |
| `apply.py` | the small changes in Couch TV's own files; stops when a newer version moved one |
| `farm-config.example.js` | people, town, look and design: copy to `tv-home/web/farm-config.js` and fill in |
| `slim.mjs` | English and Dutch only, no comments in the scripts |
| `build.sh` | all of it, to `build/samsung/CouchTV.wgt` |
| `make-setup.py` | packs that app with a Windows installer |
| `make-patch.py` | writes `farm-0.13.45.zip`: what the farm adds to the official Samsung package |
| `make-from-official.ps1` | puts that and your own `farm-config.js` in the official package, on Windows |

`farm-0.13.45.zip` holds changed files of Couch TV, under its MIT licence (`LICENSE-couch-tv`).

    npm i esbuild acorn
    ./build.sh <couch-tv folder> [http://<computer>:5400]

Never commit a filled in `farm-config.js`, a pairing key or a calendar link: this repository is public.
