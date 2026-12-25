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

Photos are searched through the site: its own archive first, then the open and
street photo services. Only for a side none of them shows does the agent search
the web itself.

It needs Node.js 22.21 or newer, git and a graphics card (Metal, Vulkan or
Direct3D 12). On Linux without one, install a software Vulkan driver, such as
Mesa's `mesa-vulkan-drivers`.

What an agent has to know is in [AGENTS.md](AGENTS.md). Everything of a building
is in `work/`, which you can delete once its model is on the map.

## Development

```sh
npm install
npm run typecheck
npm test
```

MIT. The parts made by others are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
