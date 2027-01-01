# Toolsets

A building is modelled with one toolset, chosen with `use_toolset` before anything else. It is all the
agent has: the words in `b`, how to build with them, and commands of its own. There are no tools
common to all, and the brief of one toolset does not name the words of another (a test sees to it).

| Folder | For |
| --- | --- |
| `house/` | Storeys of windows in flat walls, of any height |
| `tower/` | A building known by its form: a skyscraper, a spire, a stadium |
| `landmark/` | A famous building as a stylised toy of itself |
| `paris/` | The ordinary buildings of Paris: a folder of toolsets, one for each district and one for the rest |
| `object/` | A thing that is no building: a monument, a fountain, a thing made up |

How a word is carried out is the generator's inside (`src/modelling/Kit.ts`), and what the agent is told of
it is in `src/modelling/Words.ts`. A toolset names the words it takes from there. Two may take the same
one, a box for instance: it is written once and each has it by its own choice. Steps of the work that build
nothing (photos, plans, comparisons, `finish`) and the checks, the ban on lattices among them, are the same for all.

## The landmark toolset

- `Brief.ts`: how a landmark is built, and its own words.
- `Soft.ts`: `b.soft` and `b.slab`, edges that look round for two triangles each.
- `Paint.ts`: `b.paint`, fields and bands painted on a face instead of built.
- `Enlarged.ts`: the command `enlarge`, the model larger than it is at zooms 12 and 11.
- `examples/eiffel-tower/`: the parts of the Eiffel Tower, as given with `set_part`. A test builds them.

## The toolsets of Paris

A language instead of solids: the agent says the storeys from the ground up, the roof and the corner, and
`b.building` builds it. What is not said is taken from the map or chosen as such a building has it.

- `ordinary/`: `paris`, the house of no district in particular.
- `eiffel/`: `paris-eiffel`, the district round the Eiffel Tower: stone of about 1900 with bow windows, some brick,
  white modern blocks. A house's year on the map tells which.
- `toon/`: `paris-toon`, the same houses as toys of themselves: few high storeys, large windows, a plain steep mansard, no bevels.
- `constructor/`: what builds them. It is no toolset and an agent never meets it.
  - `Style.ts`: what one district has other than the next: colours, usual storeys, bow windows.
  - `Language.ts`: the words and their measures. A new kind of storey is a line here.
  - `Site.ts`: of each wall, whether it looks on a street, on a yard or is shut against a neighbour.
  - `Outline.ts`: the walls of any outline, courtyards too, and the same drawn in or out.
  - `Build.ts`: walls, windows, cornice, balconies, bows, roof, chimneys, as profiles along the outline. A building
    too heavy for a zoom is made plainer step by step.
  - `Chosen.ts`: which houses are shown at zooms 12 and 11: one of each square of a grid, larger than it is.
  - `Fabric.ts`: a toolset made of a style.

A new district is a folder with one file like `eiffel/Eiffel.ts` and a line in `Toolsets.ts`. Look at photos of its streets
and at the years its buildings have on the map first, and say in the file what was found.

A block of houses wall to wall is one building to all of them (`src/osm/Block.ts`, `start --block`).

## A new toolset

1. Make a folder with a file that exports a `Toolset` (`Toolset.ts` says what each field is).
2. Add it to the list in `Toolsets.ts`. Its commands, its line in `use_toolset` and its brief follow.
3. Name it in `AGENTS.md` and in the table above, and give what is its own a test.

A word only it needs is built in its own folder with the `Hand` it gets, and not in the kit.
