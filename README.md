# ImmersiveMap Models

Tell your agent what to model and where. It can make a building, a monument,
a road or a complete bridge with its approaches, supports and markings.

This repository makes the models and nothing else. Everything runs on your own
computer, with no account and no key. It asks no site for references and sends
nothing anywhere: the agent brings what a model is made from as files, and the
finished model is files too.

1. Open the folder with your agent and describe the result you want. For example,
   "Model the junction beside the station, including the pedestrian islands."
2. The agent gets the map's data of the place, photos and, where there is one, a
   picture from above, and builds the model from them.
3. Ask for corrections in the conversation. The finished model stays in `work/`.

A finished building or object is a GLB for each of the map's zooms 13 to 16, with
its materials, credits and the pieces map tiles are put together from. A road
project is a PMTiles archive with the editable source beside it.
[Road instructions and an example](docs/road-workflow.md) are included in
`./immersive road_help`.

Models of buildings and objects are made under CC0 1.0. Record the source and
attribution of survey data and photos: they are kept with the model.

Things that are no buildings (a monument, a fountain, a sculpture) can be
modelled too, by their name and place: a real one from its photos, or one you make
up, as you describe it. They replace no building.

Building and object materials are local. The generator starts each project
with a set of named materials and saves the colours in its own `palette.json`.
Reopening the project keeps this file, including earlier custom materials.
For example, to match the stone in a facade, the agent uses `photo_colour`
and adds a colour with `add_colour` if needed. The GLB and map pieces
contain the resulting RGB values. The material index for Arnis is independent.

For an existing archive, [`map_tone`](docs/map-tone.md) prepares lighter
display copies of selected models locally. It keeps the source materials,
geometry and neighbouring models intact.

It runs on Windows 10 and 11, macOS 11 and newer, and Linux (glibc 2.28 and
newer), on x64 and ARM, and needs neither a graphics card nor anything installed:

```sh
git clone https://github.com/artembobkin/ImmersiveMapModels.git
cd ImmersiveMapModels
./immersive help        # .\immersive.cmd in PowerShell and cmd
```

The first command takes the computer's own Node.js when it is 22.21 or newer, and
otherwise downloads one into `.immersive/`; it also downloads Skia, which draws the
pictures. Both are checked by their hashes, and deleting the folder removes them.
Without git, download the repository as a ZIP. A bare Linux needs `curl` or `wget`,
and Alpine its own Node.js: `apk add nodejs`.

What an agent has to know is in [AGENTS.md](AGENTS.md). Projects and their local references are in `work/`. Keep them for edits.

## Typical New York houses

The agent can also design a stylized New York house or a row of houses. A [short recipe](docs/nyc.md) chooses the facade, entrance, fire
escape, cornice and roof. The generator adapts it to each lot and writes a
PNG preview, six GLBs for zooms 12 to 17 and two shared masonry textures.
The viewer draws distant windows directly on the walls.

For a block of typical houses on existing footprints, use `nyc_block`.
It reads the footprints out of a file of OpenStreetMap data and saves an
editable recipe with the place of each house. The [recipe guide](docs/nyc.md)
covers the full workflow.

```sh
./immersive nyc '{"name":"brooklyn","viewer":"en"}' --file recipe=examples/brooklyn.nyc
./immersive nyc_block '{"name":"williamsburg","at":[40.7174,-73.9578],"radius":85}' --file osm=map.json
```

For a [whole district](docs/nyc.md#survey-a-district), use
`nyc_area_survey` and `nyc_area`. The generator fits shared facade styles
to the original outlines, courtyards and stepped volumes. It uses
OpenStreetMap and optional NYC Open Data. At tile zooms 13 and 14 the
map keeps its ordinary light blocks. From zoom 15 onward it shows every
eligible procedural building, even on dense blocks. Window contrast
increases at 16 and street details appear at 17. For geometry costs,
see the per-zoom totals for the whole district in `coverage.json`.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build      # src/ into dist/, which ./immersive runs: commit both
npm run smoke      # a building, objects and a road, from files to finished models
```

`IMMERSIVE_SOURCE=1 ./immersive ...` runs `src/` without building it. CI does the
smoke test on clean Windows, macOS and Linux with no Node.js on them.

MIT. The parts made by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
