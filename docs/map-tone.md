# Lighter map copies of selected models

The archive maintainer can soften model colours locally before putting the
tiles on the map. The generator reads full model tiles from disk and writes
a new directory. It needs no key, network connection or regional palette.

## Preparing a selection

Put the original, uncompressed IMMT version 7 tiles under `work/`. Include
each level of detail. Use the complete originals from the archive, including
hidden neighbours. Starting with an earlier display copy would fade it twice.

Copy [the example](../examples/map-tone.json) to `work/tone.json` and replace
the sample paths and model IDs with the intended selection. Use full IDs,
including the tile prefix. Paths in the JSON are relative to `work/`.
Choose a new directory for `output`.

```sh
./immersive map_tone --args work/tone.json
```

Only tiles containing a matching model are written, each as
`Z-X-Y.tile`. Other models in the same tile keep their original bytes.
The export preserves geometry, lighting controls, model IDs, window
patterns and shadows. The original GLBs and the materials Arnis reads
are independent of this export.

The default blend keeps a hint of the original hue on the map and increases
contrast at close range. Wall and pane colours approach `#F7F6F3` and the
baked shading becomes softer.

| Tile zoom | Original colour retained |
| --- | --- |
| 13 | 13% |
| 14 | 17% |
| 15 | 23% |
| 16 and above | 30% |

Set the optional `retention` to a number from 0 to 1 to use a fixed fraction
at every level. At 1 the model bytes stay unchanged.

## Reviewing the export

Read `report.json` in the output directory. It records the number of tiles,
unique models, pieces across all levels, and requested IDs absent from
the inputs. A failed export can leave partial files. Use a fresh output
directory and wait for a completed report before using it.

Inspect the result at district and street scale, including the night view.
The command sends nothing. For a separately approved publication, bind
the prepared tiles to the matching source revisions in the map archive.
Refresh affected copies whenever the original tiles change.
