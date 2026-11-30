# Species data format

Two ready files sit next to this document:

- `species-template-blank.csv`: headers only. Fill it in Excel or Google Sheets, one row per species.
- `species-template.csv`: the same 51 columns filled with the 48 sample species, as worked examples.

Columns 36–51 come from [`BHOOMI_DEV_INTEGRATION_SPEC.md`](BHOOMI_DEV_INTEGRATION_SPEC.md). They are optional, and blank cells take the spec's defaults, so 35-column files still import unchanged.

Import through Species Library → Import (or `/import`). Keep these exact headers and every column maps automatically. Other headers work too, but you'll confirm the mapping. Choose **Merge** so rows with a matching ID or scientific name update in place.

The file is saved as UTF-8 CSV. For list columns, separate values with `;`. Month columns accept `Mar–May`, `Nov to Feb`, `Mar; Apr; May`, `monsoon` or `year round`.

## Columns

**Bold** = required. ★ = the column drives species selection or placement, so accuracy there matters most.

| # | Column | Allowed values / format | Used for |
|---|---|---|---|
| 1 | ID | optional; lowercase-hyphen, e.g. `azadirachta-indica` | stable key for re-imports (defaults to the scientific name) |
| 2 | **Scientific name** | binomial | identity, BOQ, PDF codes (first 2 letters of genus + species) |
| 3 | **Common name** | text | UI, BOQ |
| 4 | Gujarati name | text (Latin script is fine) | search, BOQ local name |
| 5 | Hindi name | text | search |
| 6 | Category | `tree` `shrub` `groundcover` `climber` `palm` `grass` `aquatic` | 3D form (palm / grass / tree / shrub geometry); `grass` + erosion use → contour hedgerows |
| 7 | ★ Layer | `canopy` `sub_canopy` `shrub` `groundcover` | palette layer balance; placement method |
| 8 | ★ Nativity | `indigenous` `keystone` `naturalized` `exotic_ornamental` | ≥60% native rule; ranking bonus |
| 9 | ★ Mature height (m) | number | 3D massing; avenue rationale |
| 10 | ★ Mature spread (m) | number | plan symbol size; tree spacing; collision; "too big for zone" penalty |
| 11 | Growth rate | `slow` `moderate` `fast` | screens and erosion cover bonus |
| 12 | ★ Soil types | list of `alluvial` `black_regur` `red_yellow` `laterite` `arid_desert` `saline_alkaline` `peaty_marshy` `sandy` `loamy` `clay` `made_up_fill` | **hard filter** |
| 13 | ★ Drainage preference | `well_drained` `moderately_drained` `poorly_drained` `any` | **hard filter** (water group) |
| 14 | pH min | number | **hard filter** when a zone has a pH override (±0.3 tolerance) |
| 15 | pH max | number | same |
| 16 | ★ Water need | `xeric` `moderate` `high` `wetland_aquatic` | **hard filter** vs zone moisture; ranking; wet/dry micro-siting |
| 17 | ★ Sun need | `full_sun` `partial_shade` `full_shade` | ranking; shade-side micro-siting |
| 18 | ★ Slope tolerance | `flat` `gentle` `steep` `erosion_control_suited` | **hard filter** (never relaxed); erosion micro-siting |
| 19 | ★ Min temp (°C) | number, the cold the plant survives | **hard filter** (climate) |
| 20 | ★ Max temp (°C) | number, the heat the plant survives | **hard filter** (climate) |
| 21 | Min rainfall (mm) | number | **hard filter** (climate, lenient) |
| 22 | Max rainfall (mm) | number | same |
| 23 | Flowering season | months | 3D seasonal colour; flowering diversity; ornamental rationale |
| 24 | Flower colour | word, e.g. `yellow` | rationale text; colour fallback |
| 25 | Flower colour hex | `#rrggbb` (optional) | exact bloom colour in plan and 3D |
| 26 | Fruiting season | months | bird-food rationale; seasonal tint |
| 27 | Wildlife value | text | species sheet |
| 28 | Leafless months | months, or `evergreen` | 3D bare canopy in those months |
| 29 | Foliage colour hex | `#rrggbb` | plan symbol and 3D foliage colour |
| 30 | Invasive | `yes` / `no` | `yes` = never recommended |
| 31 | ★ Special uses | list of `avenue_tree` `windbreak` `screen` `hedge` `erosion_control` `bioswale` `fragrant` `shade` `edible` `medicinal` `attracts_pollinators` `attracts_birds` `ornamental_flowering` `ornamental_foliage` `lawn` `sacred` | intent matching (biggest ranking factor) |
| 32 | Toxic | `yes` / `no` | penalty (heavy in edible zones) |
| 33 | Planting size | text, e.g. `2.4–3 m ht, 45 L bag` | BOQ size column |
| 34 | ★ Spacing (m) | number, planting centres | BOQ counts, shrub and groundcover density, hedgerow slips per metre |
| 35 | Notes | text | species sheet; Group B inference (below) |
| 36 | ★ Native zones | list of `trans_himalaya` `himalaya` `desert` `semi_arid` `western_ghats` `deccan` `gangetic` `north_east` `coasts` `islands`; blank = not native to India | **site-native** rule and ranking |
| 37 | ★ Min altitude (m) | integer AMSL; blank = 0 | **hard filter** (altitude) |
| 38 | ★ Max altitude (m) | integer AMSL; blank = 9999 | same |
| 39 | Root aggression | 1–5; blank = 2 | penalty near buildings, drains, paving |
| 40 | ★ Min setback (m) | number; blank = 0.5 × spread | trunk clearance in placement; zone-width filter; plan setback circle; BOQ note |
| 41 | Allergenic | 0–3; blank = 0 | penalty, strongest on sensitive-occupancy sites |
| 42 | Thorny | `yes` / `no` | **hard filter** in play areas and busy walks; bonus on boundary screens |
| 43 | Availability | `common` `regional` `rare` `seed_only`; blank = regional | penalty (bonus under conservation intent); BOQ procurement warning |
| 44 | Other local names | `ta:Name; ml:Name` (ISO-639) | search; BOQ local-name column |
| 45 | ★ Hazard class | `none` `mild` `contact_irritant` `caustic` `ingestion_toxic` `ingestion_lethal` | `caustic` and `ingestion_lethal` = **hard filter** unless restoration-only; others penalties |
| 46 | Propagation method | `seedling_container` `grafted` `propagule_direct` `truncheon_cutting` `live_stake` `field_grown` `air_layer` | BOQ stock and notes; propagules and live stakes placed along the wettest ground |
| 47 | Requires host | `yes` / `no` | **hard filter** without a host; placed within 1.5 m of one |
| 48 | Host layer | `canopy` `sub_canopy` `any_woody` | which plants count as hosts |
| 49 | Monocarpic | `yes` / `no` | −10 in avenues; BOQ replacement note |
| 50 | Years to flowering | integer | BOQ note |
| 51 | Allelopathic radius (m) | number; blank = 0 | suppresses shrubs and groundcover beneath; in edible zones, sub-canopy too |

**Group B inference.** Where columns 45–51 are blank, Bhoomi fills them. Each filled value is marked with \* in the species sheet until you confirm it by editing and saving the species:

- **Hazard class** comes from the Notes and the Toxic column:
  - "SEVERELY TOXIC", "lethal" or "fatal poisoning" (with Toxic = yes) → `ingestion_lethal`;
  - Notes that open with "CAUSTIC" or mention "severe blistering" → `caustic`;
  - other mentions of caustic, irritant or dermatitis → `contact_irritant`;
  - otherwise Toxic = yes → `ingestion_toxic`.
- **Propagation** comes from the spec's named species:
  - Rhizophoraceae mangroves → `propagule_direct`;
  - *Lannea*, *Garuga*, *Erythrina* and *Commiphora caudata* → `truncheon_cutting`;
  - the three *Salix* → `live_stake`;
  - "grafted" in the Notes → `grafted`.
- **Host requirement:** *Santalum*, *Strombosia* and *Ximenia* require a host.
- **Monocarpic:** *Corypha*, *Caryota*, *Arenga wightii* and *Wallichia*, with the lower bound of each flowering age from the spec.
- **Allelopathic radius:** the six allelopathic species named in the spec. The spec gives no radius, so it is set to half the mature spread (the drip line).

Blank optional cells get safe defaults, and the import preview lists which defaults it filled. For good palettes, fill every ★ column. In particular, `Special uses` and `Slope tolerance` have the most effect on which plants get picked.

## How species are chosen for a zone

**1. Zone profile.** Measured from the terrain for each zone, using only the part not covered by later zones or keep-outs:
- area and narrow width
- slope (mean, p75, p90)
- dominant aspect
- sun exposure: annual, with terrain shading, 1.0 = flat open ground
- wetness: topographic wetness index, 0–1
- erosion risk: slope × flow × soil erodibility × compaction
- whether it contains a low point, and the length of drainage paths inside it

From these:
- **Slope class**, from p75: <8° flat · 8–18° gentle · 18–32° steep · ≥32° erosion_control_suited.
- **Moisture**:
  - *wet* if the drainage class is poorly drained, the intent is bioswale, the soil is peaty, the zone contains a low point with wetness >0.6, or wetness is >0.85 on a flow path;
  - *dry* if well drained with wetness <0.4, or arid/sandy soil with wetness <0.55;
  - *mesic* otherwise.
- **Sun class**: >0.8 full sun · >0.5 partial · else shade.

**Site inputs** (Site report → Rules):
- **Biogeographic zone(s):** looked up from the site location, or set by hand. The built-in outlines are approximate, so a site within ~15 km of a boundary gets both zones.
- **Sensitive occupancy** (default on).
- **Conservation intent.**
- **Restoration only.**
- **BOQ local-name language.**

**Zone inputs** (Zone → Use & edges):
- **Built edges:** default on for new zones.
- **Play area.**
- **Pedestrian-intensive.**
- **Site boundary.**

The zone profile also records the distance to the nearest keep-out.

**2. Hard filters** (pass/fail):
- **Soil:** the zone's soil must be in *Soil types*. If the zone has a pH override, it must fall within pH min–max ±0.3.
- **Climate:** species min temp ≤ site's coldest nights +2 °C; species max temp ≥ site's hottest days −2 °C. Site annual rain between 0.35× the species minimum and 1.8× its maximum. Site values come from 10 years of ERA5 data.
- **Slope:** species tolerance ≥ zone slope class. This filter is never relaxed.
- **Water:**
  - `wetland_aquatic` only in wet zones;
  - `xeric` never in wet or poorly drained zones;
  - `high` never in dry zones;
  - drainage preference must not contradict the zone.
- **Altitude:** the zone's mean elevation must lie within the species' altitude range ±300 m.
- **Hazard:** `caustic` and `ingestion_lethal` species are excluded unless the project is restoration-only.
- **Thorny:** thorny species are excluded from play areas and pedestrian-intensive zones.
- **Setback:** where the zone has built edges, a species whose setback × 2 exceeds the zone width is excluded.
- **Host:** a species needing a host is excluded when no candidate of its host layer passes.
- Invasive species and species you removed from the zone are always excluded.

If too few pass (fewer than max(6, 1.4 × target count), or a main layer is empty), filters are relaxed in this order: soil → climate → altitude (to ±600 m, never further) → water. The palette is then flagged **best-effort**. Hazard, thorny, setback, host and slope never relax. The palette lists how many species each rule removed.

Zone-conditional overrides (Settings → Data → Zone overrides) replace a species' leafless months, flowering season and water need for a specific biogeographic zone before filtering. Rendering uses the same overrides.

**3. Palette size.** Total species = 3 + 1.1·log₂(area/50), clamped to 4–14. It is split across layers by intent weights (canopy / sub-canopy / shrub / groundcover):

| Intent | Canopy | Sub | Shrub | Ground |
|---|---|---|---|---|
| Avenue | .60 | .15 | .15 | .10 |
| Privacy screen | .15 | .25 | .50 | .10 |
| Shade | .55 | .20 | .15 | .10 |
| Ornamental | .15 | .25 | .35 | .25 |
| Edible | .35 | .35 | .20 | .10 |
| Erosion control | .20 | .15 | .35 | .30 |
| Bioswale | .15 | .15 | .30 | .40 |
| Open lawn | .25 | .05 | .10 | .60 (max 2 groundcovers) |

Multiple intents are averaged.

**4. Ranking score.** Each species starts at 40.

| Factor | Points |
|---|---|
| Intent match: the intent's defining use (avenue→`avenue_tree`, screen→`screen`, shade→`shade`, ornamental→`ornamental_flowering`, edible→`edible`, erosion→`erosion_control`, bioswale→`bioswale`, lawn→`lawn`) | +14 to +20 |
| Intent match: only a secondary use | +6 |
| Keystone: site-native / not / zone unknown | +20 / +12 / +14 |
| Indigenous: site-native / not / zone unknown | +15 / +7 / +10 |
| Naturalized | +3 |
| Allergenic 3 / 2 / 1, sensitive occupancy | −30 / −14 / −4 |
| Allergenic 3 / 2 / 1, otherwise | −10 / −4 / 0 |
| Availability regional / rare / seed-only | −3 / −12 / −22 (conservation intent: rare and seed-only +10) |
| Root aggression ≥4 / 3, zone has built edges or a keep-out within 3 m | −18 / −7 |
| Thorny, site-boundary zone with a screen intent or hedge use | +8 |
| Monocarpic in an avenue | −10 |
| Dry zone: xeric / moderate | +9 / +4 |
| Wet zone: high, wetland or bioswale species | +12 |
| Mesic zone: moderate water | +4 |
| Xeric species on a sloping, non-wet zone | +3 |
| Erosion need (risk >0.35 or erosion intent) + erosion species | +15 |
| Otherwise, steep-tolerant species on sloping ground | +5 |
| Full-shade tree on sunny ground | −20 |
| Full-sun species where sun <0.55 | −12 |
| Shade-tolerant understorey under a shade or avenue intent | +4 |
| Shaded aspect (<0.7) + shade-tolerant | +5 |
| Hot aspect (>1.05) + full sun | +2 |
| Fast growth: screen / erosion understorey | +8 / +4 |
| Avenue canopy that isn't slow-growing | +3 |
| Showy flowers in an ornamental zone | +8 |
| Attracts birds or pollinators | +4 |
| Hazard `ingestion_toxic` (and caustic/lethal on restoration sites): edible / play area / elsewhere | −30 / −25 / −8 |
| Hazard `contact_irritant`: edible / play area / elsewhere | −12 / −20 / −4 |
| Hazard `mild`: edible / play area / elsewhere | −8 / −4 / 0 |
| Fast growth on compacted made-up fill | +3 |
| Tree spread wider than 1.1× the zone width | −10 × (spread ÷ width), max −26 |

**5. Selection.**
- Locked species go in first.
- Each layer is filled with its top scorers. A candidate loses up to 5 points if its flowering months overlap species already picked, which spreads bloom through the year.
- **Native share.** When the site's biogeographic zone is known, the rule is:
  1. at least **60% site-native** (indigenous or keystone, with a Native zone matching the site);
  2. then at least **85% native to India**.

  Where the zone is unknown, the original rule applies: at least 60% native to India.

  In each case the lowest-scoring non-qualifying species is swapped for the best unused qualifying species in the same layer, where one exists. The palette shows both percentages.
- A host-requiring species stays only if the palette contains a host of its layer.
- Shares within each layer are proportional to score.
- With a Gemini key: Gemini receives the filtered candidates (with their rule scores), the zone profile, climate and target counts, and chooses and explains the palette. The same guard-rails (valid IDs, correct layers, locks kept, layers topped up, ≥60% native) are then re-applied.

**Rationale text** takes the strongest one clause from each topic: intent/form, erosion, water, sun, growth, flowers, wildlife, nativity.

## How plants are placed

- **Where plants can go.** Inside the zone, minus later zones and keep-outs. Positions are seeded by zone ID, so regenerating gives the same result.
- **Spacing.** A species' *Spacing (m)* if set. Otherwise canopy = max(8 m, 0.9 × spread), sub-canopy = max(4 m, 0.9 × spread), smaller layers ≈ min(spread, 1.5 × the layer default).

| Layer | Method |
|---|---|
| Canopy, avenue intent on a long zone (length/width >2.2) | Two rows along the zone's long axis, inset ~0.6 × radius. Each row gets one species. |
| Canopy, open lawn | Sparse specimen lattice at 2.6 × spacing |
| Canopy, other | Hex lattice at the average spacing, jitter 0.4. Trunks kept ~0.55 × radius from the edge. Thinned into clumps when canopy weight <0.3. |
| Sub-canopy, privacy screen | Perimeter row inset 0.5 × spacing + 1 m |
| Sub-canopy, other | Lattice at 1.15 × spacing, thinned into drifts by noise |
| Shrub, privacy screen | Two staggered perimeter rows |
| Shrub, other | Lattice at spacing, kept as beds covering 20–75% of the zone (more with a higher shrub weight). Scheduled as massed m² beds when a zone exceeds 2,600 symbols. |
| Groundcover | Area fill covering 25–80% of the zone (85% for lawns). Quantity = area ÷ spacing². Lawn grasses are scheduled in m². |
| Groundcover, erosion grass on slopes ≥4° | Contour hedgerows. Vertical interval 1.5 m, or 2 m on slopes >18°. Slips = row length ÷ spacing. |

- **Setbacks.**
  - Tree trunks keep max(Min setback, 0.55 × radius) clear of every keep-out.
  - Where the zone has built edges, the same clearance applies from the zone edge.
  - Positions that no palette species can take are left empty, and a note says how many.
- **Allelopathic canopies.**
  - No shrubs inside the radius. In edible zones, no sub-canopy either.
  - Groundcover area is reduced by the share of the zone inside the radius.
- **Hosts.** A host-requiring plant is moved to 1.2 m from its nearest host, or dropped if the zone has no host.
- **Propagules and live stakes** skip the lattice. They are planted at their spacing on the wettest 30% of the zone, as a proxy for the tide line or bank line. Confirm the line on site.
- **No crowding.** Trees keep a minimum distance from layers above them: 0.85 × combined radii for canopy, 0.55 for sub-canopy, 0.35 for shrubs.
- **Which spot gets which species** (within a layer):
  - Each species gets a quota from its share.
  - Species are grouped into drifts around random seed points.
  - Each position leans toward the species it suits best: wet-loving species to wetter cells, xeric to drier, shade-tolerant to less sunny, erosion species to higher-risk cells.
- **Kept in place when a zone is re-placed:** locked plants and plants you placed or moved yourself.
