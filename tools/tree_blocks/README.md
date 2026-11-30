# Bhoomi tree blocks

`bhoomi_tree_blocks.py` classifies every Bhoomi species by crown morphology and generates one deterministic, indexed parametric block per species. Each block has four seasonal states and three representations:

- 2D plan
- 2D elevation
- 3D mesh

It is a single Python 3.8+ file with no dependencies beyond the standard library.

```
python bhoomi_tree_blocks.py            # all 748 species -> ./out  (about 3 s with parallel workers, ~330 MB)
python bhoomi_tree_blocks.py --taxonomy # print the archetype rule table
```

With no `--csv`, the script reads `input/bhoomi-trees-MASTER-700.csv` (700 trees) plus `../../docs/species-template.csv` (Bhoomi's 48 seed species): 748 unique species.

## Output (`out/`)

| Path | Contents |
|---|---|
| `index.html` | Contact sheet of all blocks, with search and an archetype filter. Open through a local server: `python -m http.server -d out`. |
| `svg/NNN_<id>.svg` | One sheet per species: plan (top) and elevation (bottom) for each season, drawn at one scale. |
| `dxf/bhoomi_tree_blocks_plan.dxf`, `dxf/bhoomi_tree_blocks_elevation.dxf` | DXF R12 block libraries: 748 × 4 blocks each, named `BH{index}_{ID}_{SEASON}_{PLAN or ELEV}`. Each block's base point is the trunk centre at ground level, in metres. Model space shows every block in a labelled grid. |
| `glb/NNN_<id>.glb` | glTF binary with one scene per season. Summer is the default. Y-up, metres. |
| `obj/` | Only with `--formats …,obj`. One OBJ per species (an object per season) plus a shared MTL. |
| `manifest.json` | Every variant: seed, signature, archetype, evidence, allometric parameters, season calendar, colours, mesh stats, block names and files. |
| `classification.csv` | One row per species: archetype, root feature, stem habit, foliage topology, confidence and the evidence behind the call. Review this first. |
| `taxonomy.md` | Archetype rule table with species counts. |

DXF layers:

| Layer | Contents |
|---|---|
| `BH_CROWN` | Crown boundary |
| `BH_CROWN_WINTER` | Dashed bare-crown hull |
| `BH_TRUNK` | Trunk cross-section or profile |
| `BH_LIMB` | Primary limbs (polylines with width) |
| `BH_STEM_GREEN` | Green stems (succulents) |
| `BH_FROND` | Palm fronds, straps and blades |
| `BH_ROOT` | Buttresses, stilts, prop roots, pneumatophores |
| `BH_FLOWER` | Flowers |
| `BH_SETBACK` | Dashed setback circle (spec column 40) |
| `BH_GROUND` | Ground line |

## Options

| Flag | Default | Meaning |
|---|---|---|
| `--csv FILE` (repeatable) | master + seeds | Species CSVs in the Bhoomi template format. Duplicates by scientific name are merged. |
| `--out DIR` | `./out` | Output folder |
| `--formats` | `json,svg,dxf,glb,html` | Any of `json,svg,dxf,glb,obj,html,web`. `web` is the Bhoomi viewport library: `web/index.json`, plus `web/plan/<id>.json` and `web/glb/<id>.glb` for each species. The Bhoomi server builds it automatically. |
| `--represent 2d or 3d or both` | `both` | Shortcut. `2d` drops glb/obj; `3d` drops svg/dxf/html. |
| `--seasons` | `spring,summer,autumn,winter` | Which seasonal states to emit |
| `--ages` | `mature` | `sapling,young,mature` or `all` (0.22 / 0.5 / 1.0 of mature size) |
| `--lod low or medium or high` | `medium` | Mesh density (≈1.2k / 3k / 5k triangles per state) |
| `--seed N` | `1` | Global seed. The same seed and CSV always reproduce identical blocks. |
| `--only a,b,…` | – | Species ids, indices, scientific names or genera |
| `--limit N` | – | First N species, alphabetically |
| `--jobs N` | cores − 1 | Parallel worker processes |
| `--obj-z-up` | off | Write OBJ Z-up for Rhino (GLB is always Y-up) |
| `--library-hash H` | – | Stored in `web/index.json` so the server can tell when the library changed |
| `--overrides FILE` | – | CSV with `ID,Archetype,Root feature` columns to correct a classification |
| `--no-validate` | off | Skip the manifold check |

Examples:

```
python bhoomi_tree_blocks.py --represent 2d --seasons summer,winter      # CAD blocks only
python bhoomi_tree_blocks.py --only "Ficus,Terminalia" --ages all --lod high --formats glb,obj --obj-z-up
python bhoomi_tree_blocks.py --overrides my_fixes.csv                   # after reviewing classification.csv
```

## In Rhino 8 (Python 3 ScriptEditor)

```python
import sys; sys.path.append(r"<path to your clone>\tools\tree_blocks")
import bhoomi_tree_blocks as bt
bt.rhino_create_blocks(only=["Azadirachta indica", "Bombax ceiba"], seasons=["summer", "winter"], views=["3d", "plan", "elevation"])
```

This creates native block definitions: meshes coloured per material, and curves on the `BH_*` layers. It inserts one row per species.

Without scripting, you can instead use `Insert` on the DXF libraries, or `Import` a GLB/OBJ.

## Changing the rules

All morphology lives in data tables near the top of the script (section 3). The geometry code does not need changing.

- `ARCHETYPES`: per-archetype envelope, crown base, fork height, limb angles and counts, whorls, child angles, length ratio, gravitropism, taper, DBH factor and foliage topology.
- `_vote(...)` genus and species lists, and `_root(...)` root-feature lists.
- `NOTE_RULES`: regexes over the Notes column. A negation guard ignores phrases such as "without aerial roots".
- `TRUNK_FACTOR`, `PALM_TRUNK_D`, `CROWNSHAFT`, `FAN_PALMS` and so on.
- Allometry is in `derive_params`. Seasonal densities and colours are in `phenology`.

When the 2,500-species file arrives, pass it with `--csv`. Then check `classification.csv` and fix any misfits through `--overrides` or the genus tables.
