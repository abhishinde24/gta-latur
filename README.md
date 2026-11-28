# GTA Latur

A light-hearted open-world driving game set in Latur, Maharashtra. Drive an
auto-rickshaw (and take cars, bikes, buses and tractors) around a 3D city built
from OpenStreetMap data. Plain ES modules + Three.js — no build step.

**Play:** https://aapla-latur.web.app

> Fan project, not affiliated with Rockstar Games. Map data © OpenStreetMap
> contributors (ODbL). Bundled songs in `game/music/` may be copyrighted —
> replace them with royalty-free tracks for public use.

## Run locally

```sh
cd game
python3 -m http.server 8000
# open http://localhost:8000/
```

## Controls

| Action | Keyboard | Phone |
| --- | --- | --- |
| Accelerate | W / ↑ | GO |
| Brake / reverse | S / ↓ | BRAKE |
| Steer | A D / ← → | ◀ ▶ |
| Handbrake | Space | – |
| Horn / punch | H / Space | horn |
| Get out / in | E or F | get out |
| Back to road | R | ↺ road |

## Features

- City baked from OSM data — small Ganj Golai map by default, full city with `?map=full`.
- Auto-rickshaw driving plus any vehicle you can take (auto, bike, car, bus, tractor).
- Traffic, pedestrians, and a comic traffic-police "हवालदार" heat / challan system.
- Auto-rickshaw fares, wallet and trips.
- Radio: Latur FM and a YouTube playlist.
- Day / dusk / night lighting, with Low / Medium / High quality presets.

URL options: `?map=full`, `?light=day|dusk|night`, `?quality=low|medium|high`, `?debug`.

## Project layout

```
game/       the game (static site — deploy this folder)
  js/       engine, world, physics, sims, UI
  data/     baked map data (OSM)
  vendor/   vendored Three.js
tools/      dev scripts (map bake, checks, screenshots) — not deployed
osm-raw/    raw OSM download
reference/  look-reference photos (not shipped)
```

## Dev checks

```sh
cd tools
npm install
node check-world.mjs   # layout checks
node verify.mjs        # headless Chrome checks + screenshots
```

## Deploy

Hosted on Firebase (project `aapla-latur`). `firebase.json` serves only `game/`.

```sh
firebase deploy --only hosting
```

## Contributing

Issues and pull requests are welcome — open one and say hi.
