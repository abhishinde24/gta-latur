# tools/

Dev-only scripts (not deployed). Run `npm install` here first.

- `node bake-map.mjs` – bake `osm-raw/latur.json` into `game/data/map.json` (roads, buildings, landmarks, real named places)
- `node crop-map.mjs` – crop the baked map to the small Ganj Golai map (`game/data/golai.json`)
- `node check-world.mjs` – layout, traffic, people and police checks (no browser)
- `node verify.mjs` – headless browser checks and screenshots (writes `screenshots/`)

`verify.mjs` uses Google Chrome by default. Without it, point `CHROME_PATH` at any
Chromium build, for example Playwright's Chrome for Testing:

```sh
CHROME_PATH="$HOME/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" node verify.mjs
```
