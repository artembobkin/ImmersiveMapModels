# ImmersiveMap Models

Tell your agent what to model and where. It can make a building, a monument,
a road or a complete bridge with its approaches, supports and markings.
One prompt and one key cover them all.

1. An administrator can obtain the private modelling prompt and key.
2. Paste the prompt into your agent and describe the result you want. For example,
   "Model the junction beside the station, including the pedestrian islands.
   Show me the markings before you publish."
3. Ask for corrections in the conversation. When you ask for publication,
   the agent puts the checked revision on the map and gives you its link.

The agent handles the source material, tools, area and level of detail.
[Road instructions and a local example](docs/road-workflow.md) are included
in `./immersive road_help`. A road replaces complete map cells, at every
zoom the map shows roads at. Its author
can resume the editable source from the same site and revise it.

The building workflow publishes models under CC0 1.0. A building model can be
replaced by its author. A building that has a model by someone else cannot be
modelled. The key in the prompt is yours and lasts a week.

The road layer serves compiled tiles. The site keeps the editable road
source for revisions. Record the source and attribution of survey data.
Reference images and local surveys stay in the working folder.

Things that are no buildings (a monument, a fountain, a sculpture) can be
modelled too, by their name and place: a real one from its photos, or one you make
up, as you describe it. They replace nothing on the map.

Building and object materials are local. The generator starts each project
with a set of named materials and saves the colours in its own `palette.json`.
Reopening the project keeps this file, including earlier custom materials.
For example, to match the stone in a facade, the agent uses `photo_colour`
and adds a colour with `add_colour` if needed. The GLB and map pieces
contain the resulting RGB values. The material index for Arnis is independent.

For an existing archive, [`map_tone`](docs/map-tone.md) prepares lighter
display copies of selected models locally. It keeps the source materials,
geometry and neighbouring models intact.

Photos are searched through the site: its own archive first, then the open and
street photo services. Only for a side none of them shows does the agent search
the web itself.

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

The agent can also design a stylized New York house or a row of houses
locally. A [short recipe](docs/nyc.md) chooses the facade, entrance, fire
escape, cornice and roof. The generator adapts it to each lot and writes a
PNG preview, six GLBs for zooms 12 to 17 and two shared masonry textures.
The local viewer draws distant windows directly on the walls. These studies
work without an account and stay off the map.

For a block of typical houses on existing footprints, use `nyc_block`.
It saves an editable recipe and per-house OSM placement. Construction,
facade styles and previews all run locally. After approval, `nyc_publish`
sends the finished geometry and placement data. `nyc_verify` checks the
public tiles and prints a map link. The [recipe guide](docs/nyc.md)
covers the full workflow and local inspection.

```sh
./immersive nyc '{"name":"brooklyn","viewer":"en"}' --file recipe=examples/brooklyn.nyc
./immersive nyc_block '{"name":"williamsburg","at":[40.7174,-73.9578],"radius":85}'
```

For a [whole district](docs/nyc.md#survey-a-district), use
`nyc_area_survey` and `nyc_area`. The generator fits shared facade styles
to the original outlines, courtyards and stepped volumes. It uses
OpenStreetMap and optional NYC Open Data. At tile zooms 13 and 14 the
map keeps its ordinary light blocks. From zoom 15 onward it shows every
eligible procedural building, even on dense blocks. Window contrast
increases at 16 and street details appear at 17. For geometry costs,
see the per-zoom totals for the whole district in `coverage.json`.
Inspection and construction run locally. The site checks finished
geometry and switches the entire district to the new version at once.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build      # src/ into dist/, which ./immersive runs: commit both
npm run smoke      # buildings and objects on a test site, plus a local road review
```

`IMMERSIVE_SOURCE=1 ./immersive ...` runs `src/` without building it. CI does the
smoke test on clean Windows, macOS and Linux with no Node.js on them.

MIT. The parts made by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
