# GTA Latur (GTA लातूर)

A light-hearted open-world driving game set in Latur, Maharashtra. Drive a
black-and-yellow auto-rickshaw around a 3D city built from OpenStreetMap data.
This is milestone 1: the city, the auto, controls and the HUD. There are no
missions, traffic or pedestrians yet.

Map data © OpenStreetMap contributors, licensed under the ODbL.

## Maps

- **Default: the small "Golai first" map.** It covers about 700 m around Ganj Golai (`game/data/golai.json`).
  - The Golai and the Jay Jagdamba temple are hand-built.
  - The streets have shop-house facades, poles and overhead wires, parked bikes and autos, handcarts and chai stalls.
  - Lighting uses ACES tone mapping, soft shadows and a cloudy sky.
- **`?map=full`: the whole city.** This is the milestone 1 map, 8.4 km x 6.6 km, using the same engine and the new look.

Other URL options:

| Option | Effect |
| --- | --- |
| `?light=day` / `dusk` / `night` | Start with that lighting preset (default `day`) |
| `?quality=low` / `medium` / `high` | Quality preset (default High on desktop, Medium or Low on touch devices) |
| `?debug` | Test hooks on `window.__latur`; **L** cycles day, dusk and night, **T** toggles the top-down view |

Quality presets (`game/js/settings.js`):

| Level | Pixel ratio cap | Draw distance | Shadows |
| --- | --- | --- | --- |
| Low | 1.0 | 480 m | off |
| Medium | 1.5 | 680 m | 1024 map |
| High | 2.0 | 900 m | 2048 map |

The level is saved in localStorage.

## Run locally

The game is a static site in `game/`: plain ES modules, no bundler and no
backend. Three.js is vendored in `game/vendor/three/` and loaded through an
import map. Nothing is fetched from a CDN at runtime.

```sh
cd game
python3 -m http.server 8000
# open http://localhost:8000/
```

All paths are relative, so the `game/` folder works from any sub-path on
static hosting. For example, serving the project root and opening
`http://localhost:8000/game/` also works.

Controls:

| Action | Keyboard | Phone |
| --- | --- | --- |
| Accelerate | W / ↑ | GO |
| Brake, then reverse | S / ↓ | BRAKE |
| Steer | A D / ← → | ◀ ▶ |
| Handbrake (slide) | Space | – |
| Punch (on foot) | H / Space | horn button reads "punch" |
| Back to nearest road | R | ↺ road |

Debug options: add `?debug` to the URL to expose test hooks on `window.__latur`.
With `?debug`, the T key toggles a north-up top-down view.

## Folder layout

```
game/                 served folder (deploy this)
  index.html          page, HUD markup, import map
  css/style.css       HUD / touch-control styling
  data/golai.json     small map around Ganj Golai (default, generated)
  data/map.json       full city map (?map=full, generated)
  vendor/three/       three.module.js + three.core.js (r187), LICENSE
  js/
    main.js           bootstrap, render loop, resize, debug hooks
    mapdata.js        load/decode map.json, road segment grid, roadAt()
    geom.js           2D geometry helpers (pure)
    spatial.js        uniform grids (pure)
    layout.js         landmark placement, procedural buildings, trees, colliders, spawn (pure, seeded)
    colliders.js      static collision world, circle push-out (pure)
    physics.js        arcade auto-rickshaw physics (pure)
    world.js          chunked 3D city meshes (roads, shop-house facades, instancing)
    golai.js          hand-built Ganj Golai ring + Jay Jagdamba temple
    clutter.js        street clutter placement (pure, seeded); streetlife.js renders it
    lighting.js       sky, sun/hemisphere, fog, shadows, day/dusk/night presets
    textures.js       procedural canvas textures (plaster, asphalt, facades, boards)
    settings.js       quality presets (pixel ratio, draw distance, shadows)
    landmarks.js      landmark placeholder shapes + floating labels
    rickshaw.js       low-poly auto-rickshaw model
    camera.js         chase camera + top-down camera
    input.js          keyboard + touch input
    hud.js, minimap.js
tools/                dev-only (Node), not deployed
  bake-map.mjs        OSM JSON -> game/data/map.json (+ reference SVG)
  crop-map.mjs        map.json -> game/data/golai.json (700 m around Ganj Golai)
  vendor-three.mjs    copies Three.js from node_modules into game/vendor
  check-world.mjs     Node checks of the layout (no road overlaps, determinism, spawn)
  verify.mjs          headless Chrome checks + screenshots
osm-raw/latur.json    raw Overpass download (input to the bake)
screenshots/          verification screenshots + reference-osm-northup.svg
```

"Pure" modules do not import Three.js, so they can also run in Node.

## Re-run the map bake and the crop

```sh
cd tools
node bake-map.mjs        # reads ../osm-raw/latur.json, writes ../game/data/map.json
node crop-map.mjs        # cuts map.json to 700 m around Ganj Golai -> ../game/data/golai.json
```

The crop keeps the same coordinates as the full map. It clips roads at the circle and keeps an area when its centre lies inside.

The bake does the following:

- Projects to local metres centred on the "Ganj Golai" marketplace node: x is
  east and z is south, so north is −z.
- Writes roads (class, width, name, oneway/bridge flags), building footprints
  with heights, water, parks, railway lines and a curated landmark list.
  Landmarks are matched by exact OSM name only.
- Runs orientation sanity checks. For every landmark it compares the compass
  bearing from lat/lon with the bearing from x/z. It also checks that the
  station is NW of the Golai, Basveshwar Chowk is S and Vivekanand Chowk is NE,
  and it checks handedness. The bake aborts if any check fails.
- Writes `screenshots/reference-osm-northup.svg`, drawn directly from raw
  lat/lon, for visual comparison with the game's top-down view.

## Dev tooling and checks

```sh
cd tools
npm install              # three + puppeteer-core (uses your installed Chrome, no download)
node vendor-three.mjs    # refresh game/vendor/three from node_modules
node check-world.mjs     # pure layout checks in Node
node verify.mjs          # serves the project root, drives the game in headless Chrome, writes screenshots/
node verify.mjs --photos # only the reference-photo viewpoints (01-04, 06, 07) -> screenshots/golai/compare-0N.png
```

`check-world.mjs` runs on both `golai.json` and `map.json`.

`verify.mjs` runs on the small map by default. It also does one pass on `?map=full` for the full-city orientation checks, and records draw calls and triangles at the Golai for every quality level, by day and by night.

The photo step puts the camera at about the viewpoint of each reference photo in `reference/ganj-golai/`. It saves the game image next to the photo in `screenshots/golai/`. The reference photos are CC BY-SA look references only. They appear only in those compare images and are never part of the served `game/` folder.

## How the Ganj Golai is built (`game/js/golai.js`)

The Golai is a donut-shaped building around an open-air courtyard, as in the owner's drone photo, `reference/surroundings/07`.

- **Outer facade:** at the inner edge of the roundabout road minus a footpath, about 30.2 m (from the data; `golaiFacadeRadius()` in `layout.js`).
- **Courtyard wall:** on the OSM "Ganj Golai Market" polygon, about 18.7 m. The courtyard face is arcaded and has a railing.
- **Gateway:** a pavilion on the facade facing Main Road Latur, with a passage through the ring into the courtyard. The collider is a solid donut with this passage left open.
- **Temple:** a tall yellow drum with a ribbed dome and kalash, free-standing at the centre of the courtyard. It sits on the unnamed OSM building footprint found there. The "Jagdamba Temple Golai" node, about 9.8 m off-centre, is not used.
- **Ring detail** (photos 05/06): terracotta-painted pillar bases, a crowded band of shop boards, and satellite dishes and tanks on the roof terrace.
- **Mosque:** "Masjid Azam Gunj" exists in the OSM data as a building way, and the bake now records it as a landmark at its data position.

`?debug&ringR=NN` re-renders the ring at another radius, for comparison only.

The surrounding shop-houses (small map) follow photos 06 and 07:

- dense, attached blocks of 3 to 6 storeys, taller along the big roads, with block interiors filled in;
- mostly white, cream, beige and grey, with a few faded pastels and some bare concrete;
- flat terraces with a parapet, staircase head-rooms, tanks on stands, satellite dishes, rebar stubs and hoarding frames.

On the photo 01 street, tin-clad shops with tarps and garment stalls line one side, and a modern block with a glass front, an LED sign band and vertical flex hoardings stands on the other.

Street clutter is placed deterministically by `game/js/clutter.js` and drawn by `game/js/streetlife.js`. Textures are procedural canvases in `game/js/textures.js`. Shop names are fictional; `BOARD_NAMES` lists them.

By default, `verify.mjs` uses `/Applications/Google Chrome.app`. Set
`CHROME_PATH` to use another Chrome.

## City life (milestone 2)

- **Traffic** (`roadgraph.js`, `traffic-sim.js`, drawn by `crowd-render.js`):
  - Built on a road graph made at runtime from shared OSM road nodes.
  - Mostly autos (some with a blue tarp top) and motorbikes (some carrying two riders), a few cars, an occasional red bus with a blank destination board, and the odd tractor.
  - Vehicles keep left, follow the vehicle ahead, slow down for the player and for people, turn at junctions and respect one-way streets, which keeps them going the right way round the Golai roundabout.
  - They spawn and despawn in a ring around the player, from a fixed pool drawn with one instanced mesh per vehicle type.
  - Bumping into them is gentle: they stop for a moment.
- **Pedestrians** (`peds-sim.js`):
  - They crowd in front of the temple gateway, along the arcade footpath, in the courtyard and at the handcarts and chai stalls of the photo-01 street. They are sparser in the lanes.
  - Bodies and outfits (`people.js`) follow look-reference photos in `reference/people/` (never shipped, never used as textures; characters and faces stay fictional). Looks: untucked shirt and trousers, T-shirt and jeans, elder in white kurta-pyjama with a Gandhi topi and sometimes a gamcha, kurta with a skullcap, sari with a contrast border, sari with the pallu over the head, salwar-kameez with a dupatta, burqa. Some carry a cloth bag; everyone has a blob shadow.
  - The look is derived in the renderer from each person's existing `shirt` / `legs` / `skin` numbers, so the seeded sim is unchanged. Looks are visual only.
  - Draw-call budget: the 7 `ped-*` instanced meshes plus the merged rickshaw (8 meshes) and the single skinned player put the medium chase-camera worst case at about 276 of the 300 calls `verify.mjs` allows. The building detail pass shows only on High quality.
  - They hop out of the way of the auto. If someone is too close, the auto is pushed to a stop, and a final separation pass every frame guarantees nobody is ever overlapped.
- **Horn:** H, or the touch "horn" button. Traffic ahead pulls over to the left and slows; people jump and look round.
- **Sound** (`audio.js`): a procedural WebAudio engine putter and a two-tone horn. Audio only starts after the first tap or key press. The mute chip is remembered in localStorage.
- **Radio** (`radio.js`): the panel is hidden until the 📻 Radio chip is tapped. Latur FM starts on the first tap or key and keeps playing with the panel hidden, in shuffled order; the chip shows ♪ while something plays. The YouTube station pauses whenever its panel is hidden. Checks: `node verify-radio.mjs`.
- **Getting out** (`walker.js`): E or F, or the touch "get out" button, puts you on foot.
  - W/S walk, A/D turn, Shift runs (on touch, keep holding GO).
  - You collide with buildings, vehicles and the auto.
  - The gateway passage leads into the courtyard.
  - Press E again near the auto to get back in.
- **Quality chip** in the HUD: Low / Medium / High. It sets traffic and pedestrian counts (10/16, 22/36, 40/70) along with draw distance, shadows and pixel ratio, and is saved in localStorage. The full city (`?map=full`) runs at 60% density.

Test hooks with `?debug`: `window.__latur.traffic`, `.peds`, `.walker`, `.spawnCrowd(n, dist)`, `.mode` and `.hornCount`.

## Deploy (Firebase Hosting)

Live at **https://aapla-latur.web.app** (Firebase project `aapla-latur`).
`firebase.json` serves only `game/`; tools, reference photos and screenshots are never uploaded. `game/music/*.mp3` is also excluded (copyrighted songs stay local; replace with licensed/royalty-free tracks to have the radio work online).

```sh
cd latur-game
firebase deploy --only hosting     # publish current game/ folder
```

HTML is `no-cache`, JS/CSS/JSON cache 5 min, `vendor/` caches 7 days.

## Take any vehicle, and the traffic police

- **Take any vehicle:** on foot, press E or F (or tap "get in") next to any traffic vehicle (auto, motorbike, car, bus, tractor) or a parked bike or auto, and it's yours.
  - The driver hops out, waves both arms, shouts a line in a speech bubble and jogs after you for a few seconds before giving up.
  - Your own auto, and anything you leave, stays parked where you left it, up to 6 vehicles.
  - Each type handles differently (`HANDLING` in `physics.js`). Top speeds: car about 75 km/h, bike about 69 (it leans in turns), auto about 56, bus about 35 with wide turns, tractor about 24. The camera distance changes per vehicle.
- **हवालदार heat meter:** three khaki caps at the top of the screen, an original design.
  - **Raised by:** taking a vehicle with people watching, bumping vehicles, driving on the wrong side, speeding near the Golai, driving on the footpath or plaza, and ignoring a police whistle.
  - **Fades** when you drive calmly with no police in sight.
- **Traffic police** (`police.js`): fictional, friendly and comic.
  - Havaldars in khaki with white caps ride white motorbikes, and a jeep joins at full heat. Red and blue lamps flash; there is a WebAudio whistle and a jeep hooter.
  - They follow you over the road graph and pull alongside. They never ram, and they slow for people.
  - **Caught:** if one is right next to you while you are stopped for about 2 s, a havaldar writes a challan (₹200, ₹500 or ₹1000 by heat), the heat resets and you carry on.
  - **Escape:** stay out of their sight for about 12 s and they give up.
- **Test hooks** with `?debug`: `__latur.police` (`setHeat`, `units`, `challans`), `.spawnAgentAt(type, x, z)`, `.vehicles`, `.veh`, `.takes`.

## Driving feel, the player's body, punching and fares (27 Nov 2026)

- **Steering** (`physics.js`): the digital input goes through a critically damped filter (`steerIn` / `steerOut` per vehicle) and the lock is capped so sideways acceleration stays under `latMax` (auto 6.8 m/s², bike 9, car 8, tractor 5, bus 3.5). Raise `latMax` if turns at speed feel too wide. `tools/_steer-metrics.mjs` prints the numbers.
- **Render pose** (`main.js`): vehicle, player and camera are drawn at a blend between the last two physics steps. Visuals read it; nothing writes it back into `phys` / `walker`.
- **Camera** (`camera.js`): follows a smoothed yaw and boom length and eases around walls.
- **Bumps**: only a closing speed above 0.6 m/s counts as a bump (leaning on a stopped vehicle no longer maxes police heat), and a person nudged by a stopped auto steps aside.
- **Player** (`player.js`): one skinned mesh with 13 bones. Walk / run / idle / backwards blend by speed with planted feet; he sits on whatever he drives (own auto included), steers, leans, and puts a foot down on a stopped bike; getting in or out is a 0.45 s blend. Vehicles you take are rider-less and stand empty when you leave them.
- **Punch** (on foot): nearest person within 1.4 m and ±55° is knocked back, lies down about 2 s, gets up and runs off; bystanders scatter; police heat +0.5 with witnesses, +0.25 without. Slapstick only. Standing still facing someone makes them greet you.
- **Fares** (`fares.js` pure logic, `fare-hud.js` glue, `fare-text.js` all strings and `DRIVER_NAME`):
  - While you drive an auto with no passenger, up to 3 people hail (pin over the head, dot on the minimap). Stop within 4.5 m to pick up.
  - The destination is a real landmark or named road from the map data, at least 150 m away by road. A trip card, a drop marker and a minimap pin show it; stop within 12 m to drop.
  - Fare: ₹20 + ₹12 per 100 m, up to +30% tip within par time, −₹5 per bump, never below ₹20. Getting out mid-trip or a challan loses the fare.
  - Wallet, trips and target (₹500 → 1000 → 2000 …) are saved in localStorage under `aaplaLatur.wallet.v1`; challans come out of the wallet.
- **Text pending the owner's review**: `PUNCHED_LINES` and `GREET_LINES` in `main.js`, and everything in `fare-text.js` (marked `TODO: Marathi lines pending owner review`). `DRIVER_NAME` is a placeholder.
- Dev helpers in `tools/` start with `_` (shot scripts, steering and turn metrics, budget, heat trace); they are not part of the checks.
