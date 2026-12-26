# ImmersiveMap Models

The generator of ImmersiveMap's 3D buildings. An AI agent runs it on your
machine: it finds photos of a building, models the building in JavaScript, looks
at its own model beside the photos, and puts it on the public map.

1. Open [the map](https://immersivemap.dev/map/), press **I want to
   model a building** and copy the prompt. Choose the building on the map first if
   you want it named in the prompt.
2. Paste the prompt to your agent, and tell it what to model if you clicked none.
3. The agent answers with the address of the model on the map.

A model is given to the map under CC0 1.0, free for anyone to use. It can be
replaced by its author. A building that has a model by someone else cannot be
modelled. The key in the prompt is yours and lasts a week.

Things that are no buildings (a monument, a fountain, a sculpture) can be
modelled too, by their name and place: a real one from its photos, or one you make
up, as you describe it. They replace nothing on the map.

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

What an agent has to know is in [AGENTS.md](AGENTS.md). Everything of a building
is in `work/`, which you can delete once its model is on the map.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build      # src/ into dist/, which ./immersive runs: commit both
npm run smoke      # a building from beginning to end, on a site of the test's own
```

`IMMERSIVE_SOURCE=1 ./immersive ...` runs `src/` without building it. CI does the
smoke test on clean Windows, macOS and Linux with no Node.js on them.

MIT. The parts made by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
