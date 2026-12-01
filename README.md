# Bhoomi — Landscape Intelligence Studio

Terrain-literate planting design: read a site's slope, drainage, sun and climate, match a native-first species palette to each intervention zone, lay out an editable plan, and study it in 3D — in one persistent viewport.

<!-- demo-gif:start -->
<p align="center">
  <img src="docs/demo.gif" alt="Bhoomi: opening the Pavagadh hillside demo, drawing a new planting zone, choosing erosion control and letting the rules engine plant it, then orbiting the planted 3D terrain" width="100%">
</p>
<!-- demo-gif:end -->

## Run it

Needs Node 20+ (developed on Node 24). Python 3.8+ is optional; without it the 3D tree blocks fall back to simple massing.

```bash
git clone <your-repo-url> bhoomi
cd bhoomi
npm install
npm run dev
```

Open http://localhost:5173. The API runs on :8787 and Vite proxies `/api` to it.

On the first run the server fills `data/` from `seed-data/`: the full 748-species library (with the integration-spec columns) and the two demo projects. If Python is found, it then builds the tree-block library in `data/blocks/` within a few seconds. `data/` is your working copy and isn't tracked by Git. To reset to the shipped data, delete `data/` and restart.

### Repository layout

| Path | What it is |
|---|---|
| `src/` | React studio (viewport, panels, exports) |
| `server/` | Express API (`app.ts`), local entry (`index.ts`), storage, tree-block builder |
| `shared/` | Logic used by both: terrain engine, matching rules, placement, species import, tests |
| `tools/tree_blocks/` | Parametric tree-block generator (stdlib Python) and its master species CSV |
| `seed-data/` | The species library and demo projects a fresh install starts from |
| `docs/` | Species schema, CSV templates, the integration spec |
| `netlify/`, `netlify.toml` | Netlify hosting (API as one function, data in Netlify Blobs) |
| `scripts/` | Command-line import, template writer, Netlify packaging |

### Branches

- `main` is the stable, deployable branch, tagged `v1.0.0`.
- `develop` is where new work goes. Merge into `main` when it's ready to release.

Production:

```bash
npm run build
npm start
```

Serves the built app and API together on http://localhost:8787.

Tests (terrain engine, matching, integration-spec rules, placement, contour hedgerows, species import):

```bash
npm test
```

### Hosted on Netlify

Live at https://bhoomi-studio.netlify.app (Netlify team `oneo-space-pdc`, open access, no passcode).

Two ways to deploy:
- **From your computer:** run `npm run deploy:netlify` (needs the Netlify CLI and a login).
- **From the Git repo:** in Netlify, choose Add new project → Import from Git and pick this repository. `netlify.toml` already sets the build command, publish folder and functions folder, and Netlify's build image includes Python, so the tree blocks are generated during the build.

The build the studio and copies the tree-block library to `dist/blocks`. It packs the species library, the zone overrides and every project (from `data/`, or from `seed-data/` on a fresh clone) into `netlify/seed`, then deploys `dist` together with `netlify/functions/api.ts`. That function is the whole Express API, from `server/app.ts`.

On the hosted app, documents are stored in Netlify Blobs (store `bhoomi`). The first request seeds them from `netlify/seed`; later deploys don't overwrite the hosted data. To push a changed local library or new projects to an existing site, clear the store in Netlify (Blobs → bhoomi) before redeploying.

Hosted limits:
- tree blocks only change when you redeploy, and species added online fall back to simple massing;
- no DXF export (it needs Python);
- DEM uploads must be under about 6 MB;
- each API call must finish within the function timeout (10 s by default).

To emulate the hosted setup locally, use `scripts/netlify-dev.cmd`, which runs `netlify dev` on :8888.

### Configuration (`.env`, see `.env.example`)

| Variable | Purpose |
|---|---|
| `GEMINI_API_KEY` | Enables Gemini palette ranking + rationale, Search-grounded agro-climatic zone, and PDF design narrative. Without it the deterministic rules engine does all of this. |
| `GEMINI_MODEL_REASONING` / `GEMINI_MODEL_FAST` | Model overrides. Defaults `gemini-3.1-pro-preview` / `gemini-3.5-flash`, falling back through `gemini-2.5-pro` / `gemini-2.5-flash` if a model is unavailable. |
| `BHOOMI_PASSCODE` | Optional single-user passcode gate. |
| `PORT` | API port (default 8787; `npm run dev` always uses 8787). |
| `BHOOMI_PYTHON` | Python 3.8+ used to build tree blocks (default: `python`, then `py -3`, then `python3`). |

Data lives in `data/`:
- one JSON file per project;
- `species.json`;
- `species-zone-overrides.json`;
- `settings.json`;
- `blocks/`: the generated tree-block library, about 115 MB for 748 species. It is rebuilt automatically and can be deleted before zipping the project.

Delete `data/species.json` to go back to the shipped library in `seed-data/`. Settings → Restore samples loads the original 48 sample species instead.

To ship data changes with the code, copy `data/species.json` and `data/projects/` into `seed-data/` before you commit.

To import a species CSV from the command line, with the same mapping and Merge behaviour as the Import dialog:

```bash
npx tsx scripts/importSpecies.ts tools/tree_blocks/input/bhoomi-trees-MASTER-700.csv
```

## How it works

```
Site (pin → AWS Terrain Tiles | GeoTIFF/ASC/XYZ upload → proj4 reprojection)
  → 256×256 WGS84 grid → Terrain engine (shared/terrain.ts, runs in a Web Worker)
      Horn slope/aspect · priority-flood depression fill · D8 flow accumulation · TWI wetness
      · drainage lines · low points · terrain-shadowed annual sun exposure · erosion index · narrative
  → Climate (10 yrs ERA5 via Open-Meteo, Köppen; Gemini adds agro-climatic zone)
  → Zones (drawn in the viewport; later zones win overlaps; keep-outs always win)
      → Zone micro-site profile (slope p75/p90, aspect, sun, wetness class, erosion, width)
      → Site rules: biogeographic zone (lookup or manual) · sensitive occupancy · conservation · restoration-only
      → Hard filters: soil · climate · altitude ±300 m · slope · water · hazard · thorny · setback · host
        (relaxed soil→climate→altitude(600 m cap)→water, flagged best-effort; the rest never relax)
      → Ranking + one-line rationale: Gemini (structured JSON) or rules; site-native, allergen, availability,
        root, hazard and monocarpic terms; guard-rails enforce layers, locks, hosts, ≥60 % site-native + ≥85 % national
      → Placement: avenue rows · screen perimeter rows · canopy lattice with setback clearance from keep-outs
        and built edges · shrub drifts by micro-habitat · allelopathic suppression · hosts within 1.5 m ·
        propagules / live stakes on the wettest ground · groundcover areas · contour hedgerows on slopes
  → One Three.js scene: Plan (generated plan symbols) · 3D (parametric tree blocks) · Sun study, all seasonal
  → Exports: A3 PDF set · BOQ CSV/PDF with setback, stock and procurement notes · DXF tree blocks · PNG · GLB · share link
```

`shared/` is used by both server and client; `server/` is Express; `src/` is the React studio.

### Rule system (integration spec)

`docs/BHOOMI_DEV_INTEGRATION_SPEC.md` is implemented in:
- `shared/rules.ts`: defaults, site context, Group B inference and zone overrides;
- `shared/biogeo.ts`: the biogeographic zone lookup;
- `shared/matching.ts`: filters, ranking and native share;
- `shared/placement.ts`: setbacks, allelopathy, hosts, wet-edge stock and BOQ notes.

`docs/SPECIES_SCHEMA.md` lists every column and rule.

### Tree blocks (render engine)

`tools/tree_blocks/bhoomi_tree_blocks.py` classifies each species into one of 21 crown archetypes and generates its plan symbol and low-poly 3D block in four seasonal states.
- **Building:** the server builds the viewport library (`--formats web`) in `data/blocks/web` whenever the species library changes, if Python 3.8+ is available.
- **Serving:** the files are served from `/api/blocks/files`.
- **Viewport:** each plant is drawn in the season that matches the current month, taken from that species' own leafless window.
- **Fallback:** without Python, or with Settings → Plant rendering → Simple massing, the viewport uses the procedural symbols.
- **CAD export:** Export → BOQ → DXF writes plan and elevation block libraries for the plan's species.

## Working in the studio

- **Tool rail** (left): hover for names; click-and-hold or right-click for variants. Shortcuts: V select · P site · Z zone · S soil · L layers · B species · T plant · M measure · E export · 1/2/3 Plan/3D/Sun · F fit · R report.
- **Command bar** (`/`): `zone rect`, `keepout`, `soil black`, `intent bioswale`, `palette`, `place`, `species neem`, `sun dec 21 16:00`, `month apr`, `layer slope`, `exaggeration 3`, `export pdf`, `undo`…
- **Selection**: click inside a zone for its floating toolbar and inspector; drag white vertex handles, the midpoint dots to add a vertex, the ring to move; right-click a vertex to delete. Click a plant to inspect; drag a selected plant to move it.
- **Palette review**: lock species you want to keep, swap (candidates show which filters they fail), or remove-and-regenerate.

## Differences from the PRDs (deliberate)

- **React 19** instead of 18 (required by current react-three-fiber / react-leaflet).
- **Instant Mode elevation** uses AWS Terrain Tiles by default: a few PNG tiles instead of ~65 k point queries, so a site loads in ~1–2 s. Open-Topo-Data and Google Elevation remain selectable fallbacks.
- **Storage** is a JSON document store rather than better-sqlite3 (no native build step on Windows).
- **Species schema additions**: `flowering.months`, `fruiting.months`, `deciduousMonths`, `foliageColorHex`, `plantingSize`, `spacingM`, `invasive` — needed for the seasonal 3D view, BOQ and placement. The importer derives months from text like "Mar–May".
- **Plan view** is the same Three.js scene with a 1.2° field-of-view top-down camera (reads as orthographic, animates continuously to 3D); PDF plans are rendered with a true orthographic camera at a standard scale.
- **Leaflet** is used only inside the site-input dialog (search, pin, radius); zones are drawn directly on the terrain.

## Known limits

- SRTM-derived instant terrain is a ~30 m surface model (includes roofs and canopy in built-up areas); upload a survey DEM for grading-level work. The app states this in the site report.
- Hydrology is single-flow D8 on a 256² grid — indicative, not an engineering model.
- Sun exposure is terrain-only (no buildings); the Sun view shadows include placed vegetation.
- Share links work wherever this server is reachable (same machine/network unless you host it).
- Biogeographic zones come from coarse built-in outlines, not the published Rodgers & Panwar layer. Near a boundary the site gets both zones; override them in Site report → Rules if needed.
- Group B values that were inferred rather than supplied are marked \* until confirmed.
- The 48 sample species have no Group A data (native zones, altitude and so on). Until those rows are filled, shrub and groundcover layers can't count as site-native, so the 60% site-native target may show as unmet.
- Design-intelligence aid only — not a certified hydrological, geotechnical or structural survey.
