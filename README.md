# ImmersiveMap Models

Tell your agent what to model and where. It makes a building, or an object that
is no building: a monument, a fountain, a sculpture.

This repository makes the models and nothing else. Everything runs on your own
computer, with no account and no key. It asks no site for references and sends
nothing anywhere: the agent brings what a model is made from as files, and the
finished model is files too.

1. Open the folder with your agent and describe the result you want. For example,
   "Model the theatre on the main square, with its columns and the sculpture on top."
2. The agent gets the map's data of the place, photos and, where there is one, a
   picture from above, and builds the model from them.
3. Ask for corrections in the conversation. The finished model stays in `work/`.

A finished model is a GLB for each of the map's zooms 13 to 16, with its credits
and its pieces, the parts of the map's tiles. Finished models gather in `work/`,
and a new map is built from a batch of them. Building the map is not done here.

Models of buildings and objects are made under CC0 1.0. Record the source and
attribution of survey data and photos: they are kept with the model.

Things that are no buildings (a monument, a fountain, a sculpture) can be
modelled too, by their name and place: a real one from its photos, or one you make
up, as you describe it. They replace no building.

Building and object materials are local. The generator starts each project
with a set of named materials and saves the colours in its own `palette.json`.
For example, to match the stone in a facade, the agent uses `photo_colour`
and adds a colour with `add_colour` if needed. The GLB and map pieces
contain the resulting RGB values.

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

## Development

```sh
npm install
npm run typecheck
npm test
npm run build      # src/ into dist/, which ./immersive runs: commit both
npm run smoke      # a building and objects, from files to finished models
```

What a building is modelled with is a toolset, complete in a folder of its own and chosen before the
modelling begins: see [src/toolsets](src/toolsets/README.md).

`IMMERSIVE_SOURCE=1 ./immersive ...` runs `src/` without building it. CI does the
smoke test on clean Windows, macOS and Linux with no Node.js on them.

MIT. The parts made by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
