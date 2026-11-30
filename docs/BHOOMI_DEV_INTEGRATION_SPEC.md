# Bhoomi — Developer Spec: Appended Columns & Algorithm Integration

Target: the pipeline described in `SPECIES_SCHEMA.md` (zone profile → hard filters → palette size → ranking → selection → placement).

Two groups of columns:

- **Group A (36–44)** — already present in all 700 delivered rows. Ship these first.
- **Group B (45–51)** — recommended, currently encoded as prose in `Notes`. Not yet populated; add the columns, then backfill from the flagged species lists in §9.

Nothing in columns 1–35 changes. All additions are append-only, so existing imports keep working.

---

## PART 1 — GROUP A: COLUMNS ALREADY IN THE DATA

---

### 36. `Native zones`

| | |
|---|---|
| Type | list, `;`-separated |
| Values | `trans_himalaya` `himalaya` `desert` `semi_arid` `western_ghats` `deccan` `gangetic` `north_east` `coasts` `islands` |
| Blank means | not native to India (all `naturalized` and `exotic_ornamental` rows are blank) |
| Default if missing | empty list |

**What it fixes.** Your `≥60% native` rule currently reads column 8 (`Nativity`) only, which is *nationally* native. A Western Ghats dipterocarp passes that rule on a Delhi site. This column makes it **site-native**.

**Step 1 — derive the site's zone.** One-time setup: load the 10-zone biogeographic classification (Rodgers & Panwar) as a polygon layer, and resolve site lat/long against it at project creation. Cache on the project, not per zone. A site near a boundary may return two zones; keep both.

```python
site.biogeo_zones = lookup_biogeo(site.lat, site.lng)   # -> ['deccan'] or ['deccan','semi_arid']
```

**Step 2 — define local nativity.**

```python
def is_site_native(sp, site):
    if sp.nativity not in ('indigenous', 'keystone'):
        return False
    return bool(set(sp.native_zones) & set(site.biogeo_zones))
```

**Step 3 — replace the native-share rule.** Currently: *"If the palette is under 60% native, the lowest-scoring non-native is swapped for the best unused native in the same layer."*

Change to a two-level test, checked in this order:

1. `≥60%` of the palette must satisfy `is_site_native()`.
2. `≥85%` must satisfy `nativity in ('indigenous','keystone')` — the old national rule, retained as a backstop.

Swap logic is unchanged; only the predicate changes. Run rule 1 first, then rule 2 on the result.

**Step 4 — revise the nativity ranking block.** Replace the existing `+14 / +10 / +3`:

| Condition | Points |
|---|---:|
| `keystone` AND site-native | **+20** |
| `keystone`, not site-native | +12 |
| `indigenous` AND site-native | **+15** |
| `indigenous`, not site-native | +7 |
| `naturalized` | +3 |
| `exotic_ornamental` | 0 |

This is the single highest-leverage change in this document. It is what lets you tell a client "94% of this palette is native *to this landscape*," which is a defensible ESG claim; the national version is not.

**Rationale text.** Add a nativity clause: *"native to the {zone_label} biogeographic zone"* where the species is site-native. Suppress the existing generic "indigenous" clause when this fires.

---

### 37–38. `Min altitude (m)` / `Max altitude (m)`

| | |
|---|---|
| Type | integer, metres AMSL |
| Default if missing | `0` / `9999` (i.e. no constraint) |

**What it fixes — read this before dismissing it.** Min/max temperature *cannot* separate a Himalayan species from a plains species, because the annual extremes overlap. *Cedrus deodara* is `-25 / 38`. Surat's coldest night is about 10 °C and its hottest day about 42 °C. Your climate filter is:

```
species_min_temp ≤ site_coldest + 2      →  -25 ≤ 12   ✓ PASS
species_max_temp ≥ site_hottest − 2      →   38 ≥ 40   ✗ fail (by 2 °C)
```

It fails here by a hair, and will pass outright for hundreds of the 186 Himalayan species. Without altitude you will offer deodar, blue pine and *Rhododendron* on plains sites. **Do not ship batches 6–8 without this filter.**

**Where it goes.** New hard-filter group, evaluated with climate but relaxed separately.

```python
ALT_TOLERANCE = 300     # m
ALT_TOLERANCE_RELAXED = 600

def passes_altitude(sp, site, tol=ALT_TOLERANCE):
    return (sp.min_altitude - tol) <= site.altitude <= (sp.max_altitude + tol)
```

`site.altitude` = mean elevation of the zone from your existing DEM. You already compute terrain; this is free.

**Relaxation.** Your current order is soil → climate → water. Insert altitude as its own step and give it a floor:

```
soil → climate → altitude(600 m) → water
```

Altitude **never relaxes past 600 m**. If a palette still cannot fill after that, return best-effort with an explicit flag rather than widening further — a 600 m mismatch is already a different forest type.

**Ranking.** No bonus or penalty. Altitude is pass/fail only; adding a score term double-counts against the climate block.

---

### 39–40. `Root aggression` / `Min setback (m)`

| | |
|---|---|
| `Root aggression` | integer 1–5. Default `2`. |
| `Min setback (m)` | float. Default `0.5 × mature spread`. |

**What it fixes.** Right now "keep 8 m from structures" lives in `Notes` as prose the engine cannot read. Figs, *Samanea saman*, *Ficus elastica*, *Delonix regia* and *Juglans regia* all lift paving or damage drains.

**Placement — hard positional constraint.** Add to the "Where plants can go" step, alongside your existing `0.55 × radius` edge rule:

```python
def valid_position(pos, sp, zone):
    edge_d = distance_to_nearest(pos, zone.keepouts + zone.structures + zone.hard_edges)
    return edge_d >= max(sp.min_setback, 0.55 * sp.mature_spread / 2)
```

**Zone-level exclusion.** A 12 m-setback tree cannot go in a 6 m-wide zone at all — filtering positions one by one just produces an empty zone and a confusing failure. Exclude the species up front:

```python
if sp.min_setback * 2 > zone.narrow_width:
    reject(sp, reason='setback exceeds zone width')
```

**Ranking penalty.** Extend your existing *"Tree spread wider than 1.1 × the zone width"* rule with a services-proximity term:

| Condition | Points |
|---|---:|
| `root_aggression ≥ 4` and zone is within 3 m of a building, drain or paved edge | −18 |
| `root_aggression = 3`, same condition | −7 |

**Output.** Surface setback in the plan as a dashed exclusion circle, and in the BOQ notes column. This is the field that stops a lifted-kerb claim two years after handover.

---

### 41. `Allergenic`

| | |
|---|---|
| Type | integer 0–3 |
| Meaning | 0 none · 1 minor · 2 documented local allergen · 3 major regional aeroallergen |
| Default | `0` |

Level 3 in the data: *Holoptelea integrifolia*, *Casuarina equisetifolia*, *Broussonetia papyrifera*, *Pinus roxburghii*, *Pinus wallichiana*, *Pinus kesiya*, *Pinus gerardiana*, *Eucalyptus tereticornis*. Holoptelea alone is a leading cause of spring pollen allergy in Delhi, Ahmedabad and Bengaluru — and is a default street tree.

**Requires a new site-level input.** Your intent list has no concept of occupancy. Add one boolean to project setup:

```python
site.sensitive_occupancy: bool   # school, hospital, eldercare, dense residential
```

Default it to `True`. Erring toward suppression costs you a handful of tough species; erring the other way puts Holoptelea outside a paediatric ward.

**Ranking:**

| `Allergenic` | sensitive occupancy | otherwise |
|---:|---:|---:|
| 3 | **−30** | −10 |
| 2 | −14 | −4 |
| 1 | −4 | 0 |

A penalty, not a hard filter — these species are legitimate for shelterbelts, mine-spoil work and slope stabilisation far from people.

---

### 42. `Thorny`

| | |
|---|---|
| Type | `yes` / `no` |
| Default | `no` |

61 of 700 are thorny. **Hard exclude** where a zone carries either flag below; these need adding to the zone editor:

```python
zone.play_area: bool
zone.pedestrian_intensive: bool     # narrow walks, seating, corridors < 2.5 m
```

```python
if sp.thorny and (zone.play_area or zone.pedestrian_intensive):
    reject(sp, reason='thorny in pedestrian zone')
```

**Ranking bonus.** Thorny species are the *point* for stock-proof boundaries:

| Condition | Points |
|---|---:|
| Intent `privacy screen` or `hedge` use, thorny, zone is a site boundary | **+8** |

---

### 43. `Availability`

| | |
|---|---|
| Values | `common` `regional` `rare` `seed_only` |
| Default | `regional` |

Prevents the engine producing an unbuildable BOQ. A large share of the endemic Western Ghats and north-east species are `rare`.

**Ranking:**

| Value | Points |
|---|---:|
| `common` | 0 |
| `regional` | −3 |
| `rare` | −12 |
| `seed_only` | −22 |

**Override.** Add a project flag `site.conservation_intent: bool`. When true, set all four to 0 and add **+10** to `rare` and `seed_only` — for restoration and CSR briefs where scarcity is the reason to plant, not a reason to avoid.

**BOQ.** Any palette containing `rare` or `seed_only` emits a procurement warning listing those species and a suggested lead time of two planting seasons.

---

### 44. `Other local names`

| | |
|---|---|
| Format | `xx:Name; xx:Name` using ISO-639 codes (`ta` `ml` `kn` `te` `mr` `bn` `as` `or` `pa` `ks` `ne` `kh` `mn`) |

**No algorithm impact.** Two integrations only:

1. **Search** — index alongside columns 4 and 5. Indian nursery and contractor search runs on vernacular names.
2. **BOQ local-name column** — select by project state. This is what makes the document usable on site; a contractor in Kochi cannot procure from a binomial.

---

## PART 2 — GROUP B: COLUMNS TO ADD

These are currently prose in `Notes`. Each one exists because a specific failure mode showed up during data build.

---

### 45. `Hazard class` — **highest priority in Group B**

| | |
|---|---|
| Values | `none` `mild` `contact_irritant` `caustic` `ingestion_toxic` `ingestion_lethal` |
| Default | `none` |

**Why column 32 is not enough.** `Toxic = yes` currently gives −30 in edible zones and −6 elsewhere. That treats *Melia azedarach* (fruit is toxic in quantity) identically to *Cerbera odollam* (one kernel kills an adult, and it is among the most common agents of fatal poisoning in Kerala). A ranking penalty is the wrong instrument for the second case — a −30 still permits selection when alternatives are thin.

**Rules:**

```python
HARD_EXCLUDE = {'ingestion_lethal', 'caustic'}

if sp.hazard_class in HARD_EXCLUDE and not site.restoration_only:
    reject(sp, reason=f'hazard: {sp.hazard_class}')
```

`site.restoration_only` is a new project flag for forestry, mine-spoil and habitat-restoration work with no public access. Default `False`.

Remaining classes stay as ranking penalties:

| Class | Edible zone | Play area | Elsewhere |
|---|---:|---:|---:|
| `ingestion_toxic` | −30 | −25 | −8 |
| `contact_irritant` | −12 | −20 | −4 |
| `mild` | −8 | −4 | 0 |

Keep column 32 populated for backward compatibility; derive it as `hazard_class != 'none'`.

---

### 46. `Propagation method`

| | |
|---|---|
| Values | `seedling_container` `grafted` `propagule_direct` `truncheon_cutting` `live_stake` `field_grown` `air_layer` |
| Default | `seedling_container` |

**BOQ impact.** Your BOQ costs everything as bagged nursery stock. Wrong for four of these:

- `propagule_direct` — all 8 Rhizophoraceae mangroves. Viviparous propagules planted straight into tidal mud. Unit is *propagules*, cost is a fraction of bag stock, and there is no nursery stage at all.
- `truncheon_cutting` — *Lannea coromandelica*, *Garuga pinnata*, *Erythrina* spp, *Commiphora caudata*. Large cuttings pushed into the ground. Cheapest slope-greening method available in India.
- `live_stake` — *Salix tetrasperma*, *Salix alba*, *Salix denticulata*. Stakes driven into wet ground; the standard Himalayan riverbank bioengineering technique.
- `grafted` — all orchard fruit in Batch 11. Seedling stock will not come true, may be male, and fruits 4–6 years later.

**Placement impact.** `propagule_direct` and `live_stake` bypass your lattice placement entirely — they follow tide level and bank line respectively. Route these to a separate placement routine or mark the zone for manual layout.

---

### 47. `Requires host` / 48. `Host layer`

| | |
|---|---|
| `Requires host` | `yes` / `no`. Default `no`. |
| `Host layer` | `canopy` `sub_canopy` `any_woody`. Blank if not required. |

Affects *Santalum album*, *Strombosia ceylanica*, *Ximenia americana* — all root hemiparasites that die within two years in open ground.

```python
if sp.requires_host:
    if not zone.has_layer(sp.host_layer) and not palette.contains_layer(sp.host_layer):
        reject(sp, reason='no compatible host in palette')
    else:
        constrain_position(sp, within=1.5, of_layer=sp.host_layer)
```

Without this the engine silently produces a plan that fails at year two, and nobody connects the failure to the specification.

---

### 49. `Monocarpic` / 50. `Years to flowering`

| | |
|---|---|
| `Monocarpic` | `yes` / `no`. Default `no`. |
| `Years to flowering` | integer. Blank unless monocarpic. |

*Corypha umbraculifera* (30–60 yrs), *Caryota urens* (15–20), *Arenga wightii* (12–15), *Wallichia disticha* (10–15). These flower once, then die.

**3D model:** remove the instance from the timeline after `years_to_flowering + 2`.
**BOQ:** add a replacement-provision note.
**Ranking:** −10 where intent is `avenue` (a monocarpic avenue develops gaps), 0 elsewhere.

---

### 51. `Allelopathic radius (m)`

| | |
|---|---|
| Type | float. Default `0`. |

*Juglans regia* (juglone kills tomatoes, apples and many ornamentals), *Pinus roxburghii*, *Pinus kesiya*, *Eucalyptus tereticornis*, *Casuarina equisetifolia*, *Acacia auriculiformis*.

```python
for pos in canopy_positions_of(sp) if sp.allelopathic_radius > 0:
    suppress_lower_layers(around=pos, radius=sp.allelopathic_radius)
```

Suppress `shrub` and `groundcover` placement inside the radius, and never place an edible-zone species there. A walnut over a kitchen garden is a slow, invisible failure.

---

## PART 3 — ZONE-CONDITIONAL ATTRIBUTES

`Leafless months`, `Flowering season` and `Water need` are all zone-dependent. *Ficus religiosa* is bare in March in Gujarat and barely deciduous in Kerala. Every row currently holds a national average.

Minimum viable fix — a join table, not more columns:

```sql
CREATE TABLE species_zone_override (
  species_id      TEXT,
  biogeo_zone     TEXT,
  leafless_months TEXT,
  flowering_season TEXT,
  water_need      TEXT,
  PRIMARY KEY (species_id, biogeo_zone)
);
```

Resolution order: exact `(species, site zone)` → national value from the main row. Backfill only the ~80 species that actually appear in most palettes; the long tail can keep the national average. Until then, treat the 3D bare-canopy output and the bloom-spreading rule as approximate.

---

## PART 4 — REVISED PIPELINE

Changes marked **▲**.

```
1. ZONE PROFILE
   + site.altitude              (mean DEM elevation)        ▲
   + site.biogeo_zones          (polygon lookup, cached)    ▲
   + site.sensitive_occupancy   (project flag)              ▲
   + site.conservation_intent   (project flag)              ▲
   + site.restoration_only      (project flag)              ▲
   + zone.play_area / zone.pedestrian_intensive             ▲

2. HARD FILTERS  (pass/fail)
   soil · climate · slope · water           [unchanged]
   + altitude          ±300 m                                ▲
   + hazard_class ∈ {ingestion_lethal, caustic}
     unless restoration_only                                 ▲
   + thorny AND (play_area OR pedestrian_intensive)          ▲
   + min_setback × 2 > zone.narrow_width                     ▲
   + requires_host AND no host available                     ▲
   invasive = yes                            [unchanged]

   Relaxation: soil → climate → altitude(600 m cap) → water  ▲
   Hazard, thorny and host filters NEVER relax.              ▲

3. PALETTE SIZE                             [unchanged]

4. RANKING  (base 40)
   [all existing terms retained]
   ▲ nativity block replaced (§36)
   ▲ allergenic            −30 … 0
   ▲ availability          −22 … 0  (inverted if conservation_intent)
   ▲ root aggression near structures  −18 / −7
   ▲ thorny on boundary + screen intent  +8
   ▲ hazard_class (non-excluded)   −30 … 0
   ▲ monocarpic + avenue intent    −10

5. SELECTION
   ▲ ≥60% site-native  (was ≥60% national native)
   ▲ ≥85% national native as backstop
   [rest unchanged]

6. PLACEMENT
   ▲ position rejected if edge distance < min_setback
   ▲ host-requiring species constrained within 1.5 m of host
   ▲ allelopathic radius suppresses lower layers
   ▲ propagule_direct / live_stake → separate routine
```

---

## PART 5 — MIGRATION CHECKLIST

1. `ALTER TABLE` — add 36–44 as nullable with the defaults in §Part 1. Your existing 48 rows then behave exactly as they do today.
2. Import the 700 master rows with **Merge**. Confirm the 9 new header mappings once; they persist.
3. Add the altitude filter and the biogeo lookup. **Do this before anyone runs a Himalayan or Ghats site.**
4. Add Group B columns as nullable. Backfill `Hazard class` first — the species needing it are already identifiable by `Toxic = yes` plus the phrase "not recommended in public landscape" in `Notes`.
5. Add the five project flags to site setup. Default `sensitive_occupancy = True`, the rest `False`.
6. Re-run a known-good project from before the change and diff the palette. Expect: fewer exotics, fewer rare species, some allergenic species dropping out. If a Himalayan species disappears from a plains site, the altitude filter is working.

---

## PART 6 — PRIORITY ORDER

| | Change | Why now |
|---|---|---|
| 1 | Altitude hard filter | Without it, 186 Himalayan species leak onto plains sites |
| 2 | `Hazard class` + hard exclude | Liability. `ingestion_lethal` species are currently selectable |
| 3 | Site-native rule (§36) | Turns the native claim into one that survives an audit |
| 4 | `Min setback` in placement | Lifted paving is the most common post-handover claim |
| 5 | `Allergenic` penalty | Holoptelea near a school is a foreseeable harm |
| 6 | `Availability` penalty | Stops unbuildable BOQs |
| 7 | `Propagation method` | Mangrove and grafted stock currently cost wrong |
| 8 | `Requires host` | Silent year-two failures |
| 9 | Allelopathic radius, monocarpic | Lower frequency, real when they hit |
| 10 | Zone-override join table | The engine's whole premise, but it can ship after the above |
