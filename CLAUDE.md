# Bhoomi — notes for Claude sessions

Terrain-literate planting-design studio for a landscape designer in Ahmedabad. Built from two PRDs: a Master PRD (features) and a Rhino-inspired frontend PRD (one persistent 3D viewport, icon rail, command bar, contextual inspector, no page-per-feature). README.md covers setup, architecture and the deliberate deviations from those PRDs; docs/SPECIES_SCHEMA.md covers the species format and the exact selection/placement rules. Read both before changing behaviour.

## Commands
- `npm install`, then `npm run dev`. API runs on :8787 (tsx watch), Vite on :5173, and Vite proxies `/api`.
- `npm test` runs node:test in `shared/terrain.test.ts`: terrain, sun, low points, palette + placement, contour hedgerows, species import and CSV round-trip. Keep it green.
- `npm run typecheck` (TypeScript 7) and `npm run build`. `npm start` serves `dist` and the API together on :8787.
- Windows: if `node` isn't on PATH, prepend `C:\Program Files\nodejs`.

## Layout
- `shared/` is pure logic used by both server and client:
  - `types.ts` — data model
  - `terrain.ts` — engine
  - `matching.ts` — zone profile, hard filters, scoring, rules palette, label points
  - `placement.ts` — layouts, hedgerows, BOQ
  - `speciesIO.ts` — import mapping/normalising and CSV export
  - `sun.ts` — suncalc adapter
  - `seedSpecies.ts` — 48 species
- `server/` is Express:
  - `index.ts` — routes
  - `store.ts` — JSON files in `data/`
  - `elevation.ts` — AWS Terrarium tiles → Open-Topo-Data → Google
  - `dem.ts` — GeoTIFF/ASC/XYZ + proj4
  - `climate.ts` — Open-Meteo ERA5 + Köppen + Gemini zone label
  - `gemini.ts` — structured JSON only, model fallback chain
  - `palette.ts` — filter → Gemini/rules → guard-rails; narrative
- `src/` is the React 19 studio:
  - `store/studio.ts` — one zustand store: project, UI state, undo history, autosave, `viewportApi` for exports
  - `components/viewport/` — R3F scene: TerrainMesh (canvas texture painted by `lib/texture.ts`), Plants (instanced plan symbols vs 3D massing), Overlays (zones, handles, labels, draft, measure), CameraRig, SunRig
  - `components/studio/` — shell: TopBar, IconRail, BottomBar/commands, Inspector/ZoneInspector/SiteReport, drawers and modals
  - `lib/exportPdf.ts` — A3 sheets, BOQ PDF, PNG, GLB

## Conventions and gotchas
- Grids are node-registered N×N (row 0 = north). Local frame: x east, y north (metres). Three.js world: X = x, Z = −y, Y = (elev − min) × exaggeration. Polygons and positions are stored as `[lon, lat]`.
- suncalc is **v2**: degrees, azimuth clockwise from north. Always go through `shared/sun.ts`.
- Plan view is the same perspective camera at 1.2° FOV straight down; it is not a separate renderer. A fit request snaps the FOV first (see CameraRig).
- Zustand selectors must return stable references. No `.filter()`, or `?? []` with a new array, inside `useStudio(...)` — that caused an infinite render loop once.
- jsPDF Helvetica is WinAnsi only; all text passes through `pdfSafe` via `makeDoc`.
- Hard filters stay deterministic. Gemini only ranks and explains, and its output is re-validated.
- When testing in the Claude Browser pane, a hidden pane pauses requestAnimationFrame. Take screenshots to force frames before reading 3D state or exporting.
- After editing `shared/` or `server/`, the API restarts via tsx watch; wait a few seconds before API calls.

## Status (as of 2026-09-14)
- Everything in both PRDs is implemented and was verified end to end: instant site, DEM upload, terrain report, zones, palette, placement, 3D and sun, all exports, share link, species import.
- No `GEMINI_API_KEY` has been set yet, so the rules engine is active. The Gemini path hasn't been exercised against the live API.
- The designer's 2,500-species dataset is pending; it will arrive in the `docs/species-template.csv` format.
- Sample species facts worth the designer's review: Typha domingensis vs T. angustifolia, Nerium marked indigenous, Acorus, some Gujarati names.
- **Integration spec** (`docs/BHOOMI_DEV_INTEGRATION_SPEC.md`), implemented 2026-09-29:
  - columns 36–51 are in `SpeciesRecord`;
  - `shared/rules.ts` has the defaults, `SiteContext`, Group B inference (marked in `inferred`) and zone overrides;
  - `shared/biogeo.ts` has coarse zone outlines;
  - the filters, ranking and native share are in `matching.ts`;
  - setbacks, allelopathy, hosts and wet-edge stock are in `placement.ts`;
  - the project's `siteRules` and the zone flags `hardEdges` / `playArea` / `pedestrianIntensive` / `siteBoundary` drive them.

  `shared/rules.test.ts` covers the rules. The library now holds 748 species: the 700-row master was imported with `scripts/importSpecies.ts`. Settings → Restore samples goes back to the original 48.
- **Tree blocks** (`tools/tree_blocks/bhoomi_tree_blocks.py`, stdlib Python):
  - `server/blocks.ts` runs it with `--formats web --lod low` into `data/blocks/web` whenever the library changes (debounced 3 s);
  - `src/lib/blocks.ts` loads the index, plan JSON and GLBs, and picks the season with the same calendar as the generator;
  - `Plants.tsx` draws them instanced, and falls back to procedural massing;
  - DXF export goes through `/api/blocks/cad`.
- `npm run dev` pins the API to `PORT=8787`: the Claude preview launcher sets `PORT` to Vite's port, which previously made the API collide with Vite.
- `data/` holds two demo projects: "Pavagadh Hillside Restoration (demo)" and "Bopal Courtyard Residence (demo, synthetic DEM)".
- Git: archived as a repo on 2026-11-30 (branches `main` + `develop`, tag `v1.0.0`). A fresh clone fills `data/` from the tracked `seed-data/` on first run (`server/store.ts`); refresh `seed-data/` from `data/` before committing data changes.
- Hosted at https://bhoomi-studio.netlify.app (`netlify/functions/api.ts`, Netlify Blobs). The team's Netlify login protection had to be relaxed in the dashboard before it was public.
