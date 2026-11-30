#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Bhoomi Tree Blocks — botanical topology framework + parametric tree-block generator.

Reads the Bhoomi species CSVs (the 700-row master list and the 48-species studio
library = 748 species), classifies every species into a morphological archetype,
and generates one deterministic, indexed parametric block per species with four
seasonal states, as:

  2D  plan + elevation vector blocks  -> SVG sheets, DXF (R12) block libraries
  3D  low/medium-poly closed meshes   -> GLB (one scene per season), OBJ
  data  morphology manifest (JSON), classification report (CSV), taxonomy (MD),
        contact-sheet index (HTML)

Pure Python 3.8+ standard library. Runs from a shell, and inside Rhino 8's
Python 3 script editor (see `rhino_create_blocks`).

Layout of this file (data is kept separate from geometry):
  1  geometry kernel ............ vectors, colours
  2  species data ............... Species dataclass, CSV loader
  3  botanical taxonomy ......... Archetype rules table, classifier
  4  allometry .................. TreeParams (height/spread/DBH/crown rules)
  5  phenology .................. SeasonState per species (spring…winter)
  6  plant model ................ parts (tubes, ellipsoids, ribbons, prisms, cones)
  7  generators ................. tree / palm / rosette / bamboo / tussock / aquatic / mat
  8  representations ............ 3D mesh builder + manifold check, 2D plan/elevation
  9  writers .................... SVG, DXF, GLB, OBJ, JSON, HTML
 10  pipeline + CLI ............. batch generation of all indexed variants
 11  Rhino adapter .............. optional RhinoCommon block creation

Coordinates: metres, Z up, trunk base at the origin. GLB/OBJ are written Y-up.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import random
import re
import struct
import sys
import time
from dataclasses import dataclass, field
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

__version__ = "1.0.0"

Vec3 = Tuple[float, float, float]
Vec2 = Tuple[float, float]

TAU = 2.0 * math.pi
GOLDEN_ANGLE = math.radians(137.50776)  # phyllotactic divergence angle
UP: Vec3 = (0.0, 0.0, 1.0)
SEASONS = ("spring", "summer", "autumn", "winter")
AGE_CLASSES = {"sapling": 0.22, "young": 0.5, "mature": 1.0}
EXPECTED_VARIANTS = 748
MIN_RADIUS = 0.006

# =============================================================================
# 1. GEOMETRY KERNEL
# =============================================================================


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def vadd(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def vsub(a: Vec3, b: Vec3) -> Vec3:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def vmul(a: Vec3, s: float) -> Vec3:
    return (a[0] * s, a[1] * s, a[2] * s)


def vdot(a: Vec3, b: Vec3) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def vcross(a: Vec3, b: Vec3) -> Vec3:
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def vlen(a: Vec3) -> float:
    return math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2])


def vnorm(a: Vec3, fallback: Vec3 = UP) -> Vec3:
    l = vlen(a)
    return (a[0] / l, a[1] / l, a[2] / l) if l > 1e-12 else fallback


def vlerp(a: Vec3, b: Vec3, t: float) -> Vec3:
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)


def rotate(v: Vec3, axis: Vec3, angle: float) -> Vec3:
    """Rodrigues rotation of v about a unit-normalised axis."""
    k = vnorm(axis)
    c, s = math.cos(angle), math.sin(angle)
    kxv = vcross(k, v)
    kdv = vdot(k, v)
    return (
        v[0] * c + kxv[0] * s + k[0] * kdv * (1 - c),
        v[1] * c + kxv[1] * s + k[1] * kdv * (1 - c),
        v[2] * c + kxv[2] * s + k[2] * kdv * (1 - c),
    )


def any_perp(v: Vec3) -> Vec3:
    a = (1.0, 0.0, 0.0) if abs(v[0]) < 0.9 else (0.0, 1.0, 0.0)
    return vnorm(vcross(v, a))


def direction(azimuth: float, polar: float) -> Vec3:
    """Unit vector from azimuth (from +X, CCW) and polar angle (from +Z)."""
    s = math.sin(polar)
    return (s * math.cos(azimuth), s * math.sin(azimuth), math.cos(polar))


def hex_to_rgb(h: str) -> Tuple[float, float, float]:
    h = h.strip().lstrip("#")
    if len(h) != 6:
        return (0.4, 0.5, 0.3)
    return (int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0)


def rgb_to_hex(c: Sequence[float]) -> str:
    return "#%02x%02x%02x" % tuple(int(round(clamp(x, 0, 1) * 255)) for x in c[:3])


def mix_hex(a: str, b: str, t: float) -> str:
    ca, cb = hex_to_rgb(a), hex_to_rgb(b)
    return rgb_to_hex([lerp(ca[i], cb[i], t) for i in range(3)])


def shade_hex(a: str, f: float) -> str:
    return rgb_to_hex([x * f for x in hex_to_rgb(a)])


COLOUR_WORDS: Dict[str, str] = {
    "scarlet": "#d9362b", "crimson": "#a3162e", "red": "#c8322b", "maroon": "#7b1e3a", "wine": "#7b2b3a",
    "pink": "#e27fa5", "magenta": "#c2185b", "purple": "#6d3a6f", "mauve": "#b784a7", "lilac": "#b69bd0",
    "lavender": "#b39ddb", "violet": "#7d5ba6", "blue": "#4568b8", "orange": "#e2792e", "coppery": "#b8672e",
    "copper": "#b8672e", "bronze": "#9a6a2c", "golden": "#d9a52b", "gold": "#d9a52b", "yellow": "#e3c33b",
    "cream": "#efe6c8", "white": "#f4f1e6", "silvery": "#cfd6cf", "silver": "#cfd6cf", "brown": "#7a5a3a",
    "greenish": "#b5c98a", "green": "#8fb35a",
}
BARK_HEX = "#6e5a47"
DEAD_HEX = "#9c7a4c"
CROWNSHAFT_HEX = "#6f8f4a"
GREEN_STEM_HEX = "#6f8a55"


def colour_from_words(text: str) -> Optional[str]:
    s = (text or "").lower()
    for word, hx in COLOUR_WORDS.items():
        if re.search(r"\b" + word + r"\b", s):
            return hx
    return None


# =============================================================================
# 2. SPECIES DATA
# =============================================================================

MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]


def parse_months(text: str) -> List[int]:
    """'Feb; Mar', 'Mar–May', 'Nov to Feb', 'evergreen' -> sorted month numbers."""
    s = (text or "").strip().lower()
    if not s or s.startswith("evergreen") or s in ("none", "-", "no", "n/a"):
        return []
    found: List[int] = []
    for tok in re.findall(r"[a-z]{3,}|\d{1,2}", s):
        m = int(tok) if tok.isdigit() else (MONTH_NAMES.index(tok[:3]) + 1 if tok[:3] in MONTH_NAMES else 0)
        if 1 <= m <= 12:
            found.append(m)
    if len(found) == 2 and re.search(r"[-–—]|\bto\b", s):
        a, b = found
        seq, m = [], a
        for _ in range(12):
            seq.append(m)
            if m == b:
                break
            m = m % 12 + 1
        found = seq
    return sorted(set(found))


@dataclass
class Species:
    """The subset of a Bhoomi species row that drives morphology and phenology."""

    id: str
    scientific: str
    common: str
    category: str
    layer: str
    nativity: str
    height: float
    spread: float
    growth: str
    leafless: List[int]
    flowering: List[int]
    flower_hex: Optional[str]
    foliage_hex: str
    uses: List[str]
    notes: str
    thorny: bool = False
    min_setback: Optional[float] = None
    root_aggression: int = 2
    source: str = ""
    index: int = -1

    @property
    def genus(self) -> str:
        return self.scientific.split()[0] if self.scientific else ""

    @property
    def binomial(self) -> str:
        return " ".join(self.scientific.split()[:2])

    @property
    def code(self) -> str:
        return re.sub(r"[^A-Z0-9]+", "_", self.id.upper()).strip("_")[:40]


def _col(row: Dict[str, str], *names: str, default: str = "") -> str:
    for n in names:
        v = row.get(n)
        if v is not None and str(v).strip() != "":
            return str(v).strip()
    return default


def _num(text: str, default: float) -> float:
    try:
        return float(re.sub(r"[^\d.\-]", "", text))
    except (TypeError, ValueError):
        return default


def load_species(paths: Sequence[str]) -> List[Species]:
    """Load and merge species CSVs (Bhoomi template columns). Duplicates by
    scientific name keep the first occurrence. Indices are assigned in
    alphabetical order of scientific name, so they are stable for a given set."""
    seen = set()
    out: List[Species] = []
    for path in paths:
        with open(path, encoding="utf-8-sig", newline="") as fh:
            for row in csv.DictReader(fh):
                sci = _col(row, "Scientific name", "scientificName")
                if not sci:
                    continue
                key = " ".join(sci.lower().split())
                if key in seen:
                    continue
                seen.add(key)
                flower_word = _col(row, "Flower colour", "Flower color")
                fl_hex = _col(row, "Flower colour hex")
                if not fl_hex or not re.match(r"^#?[0-9a-fA-F]{6}$", fl_hex):
                    fl_hex = colour_from_words(flower_word) or ""
                if flower_word.lower() in ("none", "") and not _col(row, "Flower colour hex"):
                    fl_hex = ""
                setback = _col(row, "Min setback (m)")
                out.append(Species(
                    id=_col(row, "ID", "id") or re.sub(r"[^a-z0-9]+", "-", key).strip("-"),
                    scientific=sci,
                    common=_col(row, "Common name", "commonName", default=sci),
                    category=_col(row, "Category", default="tree").lower(),
                    layer=_col(row, "Layer", default="canopy").lower(),
                    nativity=_col(row, "Nativity", default="indigenous").lower(),
                    height=max(0.05, _num(_col(row, "Mature height (m)"), 8.0)),
                    spread=max(0.05, _num(_col(row, "Mature spread (m)"), 6.0)),
                    growth=_col(row, "Growth rate", default="moderate").lower(),
                    leafless=parse_months(_col(row, "Leafless months", "Deciduous months / evergreen")),
                    flowering=parse_months(_col(row, "Flowering season")),
                    flower_hex=("#" + fl_hex.lstrip("#").lower()) if fl_hex else None,
                    foliage_hex="#" + (_col(row, "Foliage colour hex", default="#4f7d3f").lstrip("#").lower()),
                    uses=[u.strip() for u in re.split(r"[;,|]", _col(row, "Special uses")) if u.strip()],
                    notes=_col(row, "Notes"),
                    thorny=_col(row, "Thorny").lower() in ("yes", "y", "true", "1"),
                    min_setback=_num(setback, 0.0) if setback else None,
                    root_aggression=int(_num(_col(row, "Root aggression"), 2)),
                    source=os.path.basename(path),
                ))
    out.sort(key=lambda s: (s.scientific.lower(), s.id))
    for i, s in enumerate(out):
        s.index = i
    return out


# =============================================================================
# 3. BOTANICAL TAXONOMY — archetype rules (data) + classifier
# =============================================================================


@dataclass(frozen=True)
class Archetype:
    """Geometric rule set for one morphological archetype.

    crown_base     crown-base height as a fraction of total height (h_cb / H)
    fork           sympodial fork height as a fraction of crown depth above h_cb;
                   < 0 means a persistent leader (monopodial)
    limb_polar     primary insertion angle from vertical (deg) at crown base -> top
    limb_count     primary limbs (or tiers for tiered archetypes, stems for multi-stem)
    whorl          limbs per whorl (0 = spiral phyllotaxis, golden angle)
    child_count    lateral children per parent axis
    child_angle    child divergence from parent axis (deg)
    length_ratio   internode/branch length attenuation, child : parent
    gravitropism   + droop (pendulous), - upturn (orthotropic); applied after droop_start
    taper          trunk taper exponent, r(z) = r0 (1 - z/H)^taper
    dbh_k          multiplier on the allometric DBH = 0.012 · H^1.3
    foliage        foliage topology (see FOLIAGE_TOPOLOGIES)
    lobe_factor    foliage-lobe count multiplier
    lobe_flatten   vertical : horizontal radius ratio of lobes
    stem           single | multi | clump
    builder        which generator family builds the geometry
    """

    key: str
    label: str
    branching: str
    envelope: str
    crown_base: float
    fork: float
    limb_polar: Tuple[float, float]
    limb_count: Tuple[int, int]
    whorl: int
    child_count: Tuple[int, int]
    child_angle: Tuple[float, float]
    length_ratio: float
    gravitropism: float
    droop_start: float
    taper: float
    dbh_k: float
    foliage: str
    lobe_factor: float
    lobe_flatten: float
    stem: str
    lean_max: float
    builder: str
    rule: str


def _arch(*a) -> Archetype:
    return Archetype(*a)


ARCHETYPES: Dict[str, Archetype] = {a.key: a for a in (
    _arch("EXCURRENT_CONICAL", "Excurrent conical", "monopodial, excurrent leader", "cone",
          0.08, -1, (92, 55), (14, 30), 0, (2, 4), (35, 55), 0.45, 0.12, 0.30, 1.0, 0.85,
          "cone_tiers", 1.0, 0.45, "single", 1.5, "tree",
          "Leader to 0.97H; limbs spiral at 137.5 deg, insertion 92->55 deg up the crown, then droop; tips on a cone."),
    _arch("FASTIGIATE_COLUMNAR", "Fastigiate / columnar", "monopodial, fastigiate", "column",
          0.10, -1, (30, 14), (12, 24), 0, (1, 3), (15, 30), 0.40, -0.10, 0.50, 0.9, 0.80,
          "column_lozenge", 1.0, 1.0, "single", 1.0, "tree",
          "Steep limbs (14-30 deg) inside a superellipse column (p=4); stacked lozenge foliage."),
    _arch("PYRAMIDAL_BROADLEAF", "Pyramidal broadleaf", "monopodial, broadleaf leader", "ogive",
          0.14, -1, (78, 42), (9, 18), 0, (2, 3), (30, 50), 0.50, 0.03, 0.40, 0.85, 0.95,
          "lobe_cluster", 1.0, 0.85, "single", 2.0, "tree",
          "Leader with spiral laterals; ogive envelope (pointed top, rounded base); dense lobe cluster."),
    _arch("DECURRENT_ROUNDED", "Decurrent rounded dome", "sympodial, decurrent / deliquescent", "ellipsoid",
          0.30, 0.16, (48, 28), (3, 5), 0, (2, 4), (28, 50), 0.55, -0.06, 0.50, 0.7, 1.0,
          "lobe_cluster", 1.0, 0.80, "single", 3.0, "tree",
          "Trunk forks at h_cb + 0.16 crown depth into 3-5 scaffolds (28-48 deg); ellipsoid envelope; metaball-like lobes."),
    _arch("SPREADING_UMBRELLA", "Spreading umbrella / tabular", "sympodial, tabular", "umbrella",
          0.45, 0.04, (68, 48), (4, 6), 0, (2, 4), (30, 55), 0.60, 0.10, 0.55, 0.7, 1.05,
          "tabular_discs", 1.0, 0.45, "single", 4.0, "tree",
          "Low fork, 4-6 scaffolds rising 48-68 deg then arching flat; wide flat-topped envelope; flattened disc lobes."),
    _arch("TIERED_WHORLED", "Tiered whorled (pagoda)", "monopodial, whorled tiers", "ogive",
          0.20, -1, (94, 80), (3, 6), 4, (2, 3), (25, 45), 0.45, -0.05, 0.60, 0.8, 1.0,
          "whorl_discs", 1.0, 0.32, "single", 1.5, "tree",
          "Leader with 3-6 tiers of ~4 near-horizontal limbs (80-94 deg); one flat disc per limb tip (Terminalia model)."),
    _arch("PENDULOUS_WEEPING", "Pendulous / weeping", "sympodial, pendulous", "ellipsoid",
          0.35, 0.12, (46, 30), (4, 7), 0, (2, 4), (25, 45), 0.60, 0.55, 0.35, 0.75, 0.95,
          "curtain", 1.0, 1.0, "single", 3.0, "tree",
          "Scaffolds arch up then droop (gravitropism 0.55 after 35% length); dome lobes plus hanging curtain drapes."),
    _arch("BANYAN_AERIAL", "Banyan (aerial prop roots)", "deliquescent, rooting limbs", "umbrella",
          0.28, 0.02, (86, 70), (5, 8), 0, (2, 4), (30, 50), 0.60, 0.03, 0.60, 0.6, 1.6,
          "lobe_cluster", 1.15, 0.70, "single", 2.0, "tree",
          "Massive near-horizontal limbs to the full spread; prop-root columns drop from limbs to ground."),
    _arch("EMERGENT_FLATCROWN", "Emergent, clean bole", "sympodial, emergent", "umbrella",
          0.62, 0.05, (58, 40), (4, 6), 0, (2, 4), (30, 50), 0.55, 0.05, 0.60, 0.9, 1.15,
          "lobe_cluster", 0.9, 0.60, "single", 1.5, "tree",
          "Clear bole to 0.62H, flat umbrella crown on top; usually buttressed."),
    _arch("OPEN_IRREGULAR", "Open irregular", "sympodial, open / sparse", "ellipsoid",
          0.35, 0.10, (62, 22), (3, 5), 0, (2, 3), (25, 60), 0.62, 0.0, 0.50, 0.75, 0.90,
          "sparse_clusters", 0.6, 0.75, "single", 6.0, "tree",
          "Few scaffolds at random 22-62 deg, lobes only at branch tips: porous, see-through crown."),
    _arch("CANDELABRA", "Candelabra", "sympodial, candelabra (Leeuwenberg model)", "ellipsoid",
          0.30, 0.12, (70, 55), (3, 5), 0, (2, 3), (40, 60), 0.60, -0.45, 0.20, 0.55, 1.10,
          "terminal_tufts", 0.8, 0.80, "single", 3.0, "tree",
          "Repeated forking; each module leaves at 55-70 deg then turns vertical (strong upturn); tufts at tips."),
    _arch("MULTISTEM_SHRUB", "Multi-stem / shrub", "basitonic, multi-stem", "mound",
          0.0, -1, (32, 10), (4, 8), 0, (2, 4), (25, 45), 0.50, -0.02, 0.50, 0.6, 1.0,
          "mound_lobes", 1.0, 0.85, "multi", 0.0, "tree",
          "4-8 stems from the base splaying 10-32 deg; mound envelope from ground; dense mound lobes."),
    _arch("PALM_PINNATE", "Palm, pinnate (solitary)", "palm, single terminal meristem", "none",
          0.80, -1, (12, 112), (12, 22), 0, (0, 0), (0, 0), 0.0, 0.5, 0.0, 0.05, 0.0,
          "frond_rosette", 1.0, 0.0, "single", 3.0, "palm",
          "Unbranched columnar stem; 12-22 arched pinnate fronds in golden-angle spiral, polar 12->112 deg by age."),
    _arch("PALM_FAN", "Palm, palmate (fan)", "palm, single terminal meristem", "none",
          0.80, -1, (18, 110), (12, 20), 0, (0, 0), (0, 0), 0.0, 0.3, 0.0, 0.05, 0.0,
          "fan_rosette", 1.0, 0.0, "single", 2.0, "palm",
          "Stout stem; petiole + palmate disc leaves in a spherical head."),
    _arch("PALM_CLUSTERING", "Palm, clustering", "palm, caespitose", "none",
          0.80, -1, (15, 105), (4, 10), 0, (0, 0), (0, 0), 0.0, 0.5, 0.0, 0.05, 0.0,
          "frond_rosette", 1.0, 0.0, "clump", 8.0, "palm",
          "4-10 stems of 45-100% height leaning out from a clump; small frond heads."),
    _arch("ROSETTE_DISTICHOUS", "Distichous fan", "rosette, leaves in one plane", "none",
          0.55, -1, (10, 75), (14, 22), 0, (0, 0), (0, 0), 0.0, 0.1, 0.0, 0.05, 0.0,
          "distichous_fan", 1.0, 0.0, "single", 1.0, "palm",
          "Leaves alternate on two opposite azimuths only, forming a flat fan (Ravenala, Wallichia)."),
    _arch("ROSETTE_STRAP", "Strap-leaf rosette", "rosette, strap leaves", "none",
          0.45, -1, (20, 125), (2, 4), 0, (0, 0), (0, 0), 0.0, 0.3, 0.0, 0.3, 1.0,
          "strap_rosette", 1.0, 0.0, "single", 4.0, "rosette",
          "Tufts of long strap leaves at branch tips (Pandanus, stilt-rooted) or from the ground (Aloe)."),
    _arch("BAMBOO_CLUMP", "Bamboo clump", "caespitose culms, sympodial rhizome", "none",
          0.0, -1, (4, 22), (10, 36), 0, (0, 0), (0, 0), 0.0, 0.35, 0.5, 0.5, 0.0,
          "culm_plumes", 1.0, 0.0, "clump", 0.0, "bamboo",
          "10-36 culms from a clump, arching outward at the top; feathery plumes along the upper culms."),
    _arch("GRASS_TUSSOCK", "Tussock / emergent reed", "basal meristem, blades", "none",
          0.0, -1, (0, 42), (18, 90), 0, (0, 0), (0, 0), 0.0, 0.6, 0.0, 0.0, 0.0,
          "tussock_blades", 1.0, 0.0, "clump", 0.0, "tussock",
          "Arching ribbon blades from a basal ring; droop grows with lean; reeds carry flower spikes."),
    _arch("AQUATIC_PELTATE", "Aquatic, peltate pads", "rhizomatous, peltate leaves", "none",
          0.0, -1, (0, 30), (7, 12), 0, (0, 0), (0, 0), 0.0, 0.0, 0.0, 0.0, 0.0,
          "peltate_pads", 1.0, 0.0, "clump", 0.0, "peltate",
          "Floating and emergent disc leaves on stalks; flowers held above the pads."),
    _arch("GROUNDCOVER_MAT", "Mat-forming groundcover", "creeping, mat", "none",
          0.0, -1, (0, 0), (5, 24), 0, (0, 0), (0, 0), 0.0, 0.0, 0.0, 0.0, 0.0,
          "mat_lobes", 1.0, 0.25, "clump", 0.0, "mat",
          "Low overlapping flattened lobes covering the spread at mature height."),
)}

ROOT_FEATURES = ("none", "buttress", "stilt", "prop_roots", "pneumatophores", "knee")
FOLIAGE_TOPOLOGIES = {
    "lobe_cluster": "clustered ellipsoid lobes (metaball-like) seeded on branch tips + envelope surface",
    "cone_tiers": "flattened lozenges along each limb, shrinking upward, plus a conical core and spire",
    "column_lozenge": "stacked vertical lozenges along the axis with small surface lobes",
    "tabular_discs": "flattened discs on the upper envelope surface (flat-topped layers)",
    "whorl_discs": "one flat disc per whorled limb, grouped by tier",
    "curtain": "dome lobes plus vertically elongated drapes hanging from drooping tips",
    "sparse_clusters": "few small lobes at branch tips only (high porosity)",
    "terminal_tufts": "compact tufts at terminal branch tips",
    "mound_lobes": "lobes over a hemispherical mound from ground level",
    "frond_rosette": "arched pinnate frond ribbons (closed prisms) in a spiral",
    "fan_rosette": "petiole ribbons with palmate disc blades",
    "distichous_fan": "leaves in a single vertical plane",
    "strap_rosette": "spiral tufts of long strap-leaf ribbons",
    "culm_plumes": "elongated plumes along the upper culms",
    "tussock_blades": "thin arching blades from a basal ring",
    "peltate_pads": "floating/emergent discs on stalks",
    "mat_lobes": "low flattened lobes",
}


# --- classification knowledge (genus / species level) -------------------------
# Each entry votes for an archetype and/or a root feature. Species keys beat genus.

_GENUS: Dict[str, Tuple[Optional[str], float]] = {}
_ROOTS: Dict[str, str] = {}
TRUNK_FACTOR: Dict[str, float] = {"Adansonia": 3.0, "Ceiba": 1.3, "Tetrameles": 1.35, "Bombax": 1.15}
CROWNSHAFT = {"Roystonea", "Areca", "Wodyetia", "Dypsis", "Ptychosperma", "Pinanga", "Bentinckia", "Veitchia", "Archontophoenix"}
FAN_PALMS = {"Borassus", "Corypha", "Livistona", "Bismarckia", "Trachycarpus", "Licuala", "Chamaerops", "Sabal", "Washingtonia", "Latania", "Pritchardia"}
CLUSTER_PALMS = {"Dypsis", "Ptychosperma", "Rhapis", "Calamus", "Chrysalidocarpus", "Pinanga", "Arenga wightii", "Phoenix paludosa"}
DISTICHOUS = {"Wallichia", "Ravenala"}
STEMLESS_PALMS = {"Nypa"}
BAMBOOS = {"Dendrocalamus", "Bambusa", "Thyrsostachys", "Ochlandra", "Melocanna", "Phyllostachys"}
PELTATE = {"Nelumbo", "Nymphaea", "Nymphoides", "Victoria"}
PHOTOSYNTHETIC_STEMS = {"Euphorbia", "Capparis decidua"}
PALM_TRUNK_D = {"Borassus": 0.65, "Corypha": 0.8, "Roystonea": 0.5, "Cocos": 0.35, "Phoenix": 0.45, "Elaeis": 0.45,
                "Areca": 0.15, "Wodyetia": 0.28, "Bismarckia": 0.45, "Livistona": 0.3, "Trachycarpus": 0.2,
                "Caryota": 0.4, "Cycas": 0.3, "Bentinckia": 0.15, "Ravenala": 0.3, "Wallichia": 0.12}


def _vote(names: str, archetype: Optional[str], weight: float = 3.0) -> None:
    for n in names.split(","):
        n = n.strip()
        if n:
            _GENUS[n] = (archetype, weight)


def _root(names: str, feature: str) -> None:
    for n in names.split(","):
        if n.strip():
            _ROOTS[n.strip()] = feature


_vote("Abies, Picea, Cedrus, Tsuga, Larix, Cryptomeria, Agathis, Keteleeria, Taiwania, Pinus, Casuarina, Metasequoia", "EXCURRENT_CONICAL")
_vote("Pinus roxburghii, Pinus gerardiana", "OPEN_IRREGULAR", 4)
_vote("Cupressus, Grevillea, Millingtonia, Poeciloneuron, Populus, Monoon longifolium, Polyalthia longifolia, Polyalthia simiarum, Polyalthia cerasoides", "FASTIGIATE_COLUMNAR")
_vote("Garcinia, Mesua, Thuja, Platycladus, Podocarpus, Nageia, Taxus, Amentotaxus, Cephalotaxus, Juniperus, Syzygium aromaticum, Magnolia insignis, Magnolia grandiflora", "PYRAMIDAL_BROADLEAF")
_vote("Delonix, Samanea, Albizia, Acacia, Vachellia, Senegalia, Pithecellobium, Peltophorum, Parkia, Enterolobium, Colvillea, Paraserianthes, Falcataria, Jacaranda, Ehretia laevis, Cordia dichotoma, Cordia myxa, Kleinhovia, Pterocarpus marsupium, Adansonia", "SPREADING_UMBRELLA")
_vote("Bombax, Ceiba, Sterculia foetida, Terminalia catappa, Terminalia mantaly, Terminalia ivorensis, Alstonia, Araucaria, Pachira, Brachychiton", "TIERED_WHORLED")
_vote("Salix, Callistemon viminalis, Schinus, Hardwickia, Duabanga, Putranjiva, Anogeissus, Parkinsonia, Tamarix, Ficus benjamina, Polyalthia pendula", "PENDULOUS_WEEPING")
_vote("Ficus benghalensis, Ficus altissima", "BANYAN_AERIAL", 5)
_vote("Tetrameles, Dipterocarpus, Shorea, Hopea, Parashorea, Octomeles, Kingiodendron, Pterygota, Antiaris, Canarium, Intsia, Altingia, Terminalia bialata, Terminalia manii, Terminalia myriocarpa, Artocarpus chaplasha", "EMERGENT_FLATCROWN")
_vote("Eucalyptus, Moringa, Erythrina, Butea, Lannea, Boswellia, Commiphora, Garuga, Cochlospermum, Gardenia, Olea, Ziziphus, Balanites, Leucaena, Prosopis, Sterculia urens, Ficus arnottiana, Ficus mollis, Wrightia tinctoria, Holarrhena", "OPEN_IRREGULAR")
_vote("Euphorbia, Plumeria, Heterophragma, Adenium, Dracaena", "CANDELABRA")
_vote("Hibiscus tiliaceus, Pemphis, Scaevola, Suriana, Carissa, Capparis, Dichrostachys, Murraya, Salvadora, Ixora, Calotropis, Cascabela, Thevetia, Volkameria, Clerodendrum, Nerium, Bougainvillea, Barleria, Lagerstroemia indica, Ficus subincisa", "MULTISTEM_SHRUB")
_vote("Mangifera, Azadirachta, Tamarindus, Madhuca, Mimusops, Manilkara, Syzygium, Millettia, Pongamia, Artocarpus, Saraca, Diospyros, Calophyllum, Quercus, Castanopsis", "DECURRENT_ROUNDED", 2)
_vote("Magnolia, Michelia, Myristica, Knema, Gymnacranthera, Ilex, Alnus, Betula, Cryptocarya, Couroupita, Polyalthia", "PYRAMIDAL_BROADLEAF", 2)
_vote("Neolamarckia, Anthocephalus, Tabebuia rosea", "TIERED_WHORLED", 3)
_vote("Oroxylum, Schefflera, Heptapleurum, Brassaiopsis, Trevesia", "CANDELABRA", 3)
_vote("Carica", "PALM_FAN", 5)
_vote("Vateria, Cullenia, Acrocarpus, Palaquium ellipticum, Hevea", "EMERGENT_FLATCROWN", 2.5)
_vote("Cassia fistula, Dalbergia sissoo, Melia dubia, Ailanthus, Sesbania, Gliricidia, Handroanthus, Rhododendron arboreum, Crescentia, Wrightia", "OPEN_IRREGULAR", 2.5)
_vote("Cassia javanica, Cassia grandis, Kigelia, Anacardium, Melia azedarach", "SPREADING_UMBRELLA", 2.5)
_vote("Viburnum, Callicarpa, Maesa, Mahonia, Coffea, Hippophae, Vaccinium, Pieris, Lyonia, Nyctanthes, Tecoma stans, Catunaregam, Psidium, Gymnosporia, Euonymus", "MULTISTEM_SHRUB", 2)
_vote("Pandanus", "ROSETTE_STRAP", 5)
_vote("Ravenala", "ROSETTE_DISTICHOUS", 5)
_root("Rhizophora, Myristica, Gymnacranthera, Bhesa, Pandanus, Kandelia", "stilt")
_root("Bruguiera, Ceriops, Xylocarpus granatum", "knee")
_root("Avicennia, Sonneratia, Xylocarpus moluccensis, Lumnitzera", "pneumatophores")
_root("Tetrameles, Dipterocarpus, Kingiodendron, Pterygota, Antiaris, Canarium, Intsia, Heritiera, Terminalia bialata, Terminalia manii, Terminalia myriocarpa, Ceiba, Bombax insigne", "buttress")
_root("Ficus benghalensis, Ficus altissima", "prop_roots")

# (regex over Notes, archetype vote, weight, label). Phrases are chosen so that
# "drooping new flush" or "conical spines" do not trigger a crown-form vote.
NOTE_RULES: List[Tuple[str, str, float, str]] = [
    (r"\bcolumnar\b", "FASTIGIATE_COLUMNAR", 2.0, "notes: columnar"),
    (r"tall and narrow|very narrow|narrow[- ]crowned|slim upright", "FASTIGIATE_COLUMNAR", 1.5, "notes: narrow habit"),
    (r"(conical|pyramidal) (habit|crown|evergreen|form|shape)|neat conical|narrow conical|narrow pyramidal", "PYRAMIDAL_BROADLEAF", 2.0, "notes: conical/pyramidal habit"),
    (r"umbrella|flat[- ]topped|flat (umbrella )?crown|flat tiered|flat crown", "SPREADING_UMBRELLA", 2.0, "notes: umbrella/flat crown"),
    (r"broad spreading|spreading (crown|shade)|broad low crown|very broad crown", "SPREADING_UMBRELLA", 1.0, "notes: broad spreading"),
    (r"\btiered\b|whorled branching|pagoda|tiered whorl", "TIERED_WHORLED", 2.5, "notes: tiered/whorled"),
    (r"\bweeping\b|drooping branch|pendulous branch|drooping (\w+[ -]){0,2}(crown|habit|foliage|shoots)", "PENDULOUS_WEEPING", 2.0, "notes: weeping/drooping habit"),
    (r"candelabra (branching|of)|thick candelabra branching", "CANDELABRA", 2.5, "notes: candelabra branching"),
    (r"gnarled|crooked", "OPEN_IRREGULAR", 1.5, "notes: gnarled/crooked"),
    (r"light airy crown|\bairy\b|open crown|sparse crown|feathery light canopy", "OPEN_IRREGULAR", 1.0, "notes: open/airy crown"),
    (r"multi-stem|sprawling|shrubby|shrub-tree", "MULTISTEM_SHRUB", 1.5, "notes: multi-stem/shrubby"),
    (r"dense (dark )?(evergreen )?(dome|crown)|dome-shaped", "DECURRENT_ROUNDED", 1.5, "notes: dense dome"),
    (r"\bemergent\b|clean bole|straight[- ]boled", "EMERGENT_FLATCROWN", 1.0, "notes: emergent/clean bole"),
]
NEGATION = re.compile(r"(without|not|unlike|no|non)[\w\s-]{0,28}$", re.I)


@dataclass
class Classification:
    archetype: str
    root: str
    stem: str
    foliage: str
    confidence: float
    evidence: List[str]
    droop_boost: float = 0.0
    photosynthetic: bool = False
    crownshaft: bool = False
    stemless: bool = False


def _lookup(sp: Species, table: Dict[str, object]):
    return table.get(sp.binomial, table.get(sp.genus))


def classify(sp: Species, overrides: Optional[Dict[str, Dict[str, str]]] = None) -> Classification:
    """Assign archetype, root feature and stem habit with a weighted vote:
    category (hard) > species/genus table (3-5) > notes phrases (1-2.5) > height:spread ratio (1)."""
    ev: List[str] = []
    g, cat, notes = sp.genus, sp.category, sp.notes or ""
    photosynthetic = sp.binomial in PHOTOSYNTHETIC_STEMS or g in PHOTOSYNTHETIC_STEMS
    arch: Optional[str] = None
    conf = 1.0

    # --- hard category routes
    if cat == "palm" or g in ("Cycas",):
        if g in STEMLESS_PALMS:
            arch, _ = "PALM_PINNATE", ev.append("stemless palm genus")
        elif g in DISTICHOUS:
            arch, _ = "ROSETTE_DISTICHOUS", ev.append("distichous genus")
        elif sp.binomial in CLUSTER_PALMS or g in CLUSTER_PALMS or re.search(r"\bclump", notes, re.I):
            arch, _ = "PALM_CLUSTERING", ev.append("clustering palm")
        elif g in FAN_PALMS:
            arch, _ = "PALM_FAN", ev.append("fan-palm genus")
        else:
            arch, _ = "PALM_PINNATE", ev.append("pinnate palm/cycad")
    elif cat == "grass":
        arch = "BAMBOO_CLUMP" if g in BAMBOOS else ("GROUNDCOVER_MAT" if sp.height < 0.25 else "GRASS_TUSSOCK")
        ev.append("category grass")
    elif cat == "aquatic":
        arch = "AQUATIC_PELTATE" if g in PELTATE else "GRASS_TUSSOCK"
        ev.append("category aquatic")
    elif cat == "groundcover":
        arch = "ROSETTE_STRAP" if g in ("Aloe", "Agave", "Sansevieria") else "GROUNDCOVER_MAT"
        ev.append("category groundcover")
    elif cat in ("shrub", "climber"):
        arch = "CANDELABRA" if g == "Euphorbia" else "MULTISTEM_SHRUB"
        ev.append("category " + cat)

    if arch is None:
        votes: Dict[str, float] = {}

        def add(k: str, w: float, why: str) -> None:
            votes[k] = votes.get(k, 0.0) + w
            ev.append("%s (+%.1f %s)" % (why, w, k))

        hit = _GENUS.get(sp.binomial)
        if hit and hit[0]:
            add(hit[0], hit[1] + 1.0, "species " + sp.binomial)
        else:
            hit = _GENUS.get(g)
            if hit and hit[0]:
                add(hit[0], hit[1], "genus " + g)
        for pattern, k, w, label in NOTE_RULES:
            m = re.search(pattern, notes, re.I)
            if m and not NEGATION.search(notes[max(0, m.start() - 30):m.start()]):
                add(k, w, label)
        ratio = sp.height / max(sp.spread, 0.1)
        if ratio >= 2.6:
            add("FASTIGIATE_COLUMNAR", 1.2, "H:S %.1f" % ratio)
        elif ratio <= 0.85 and sp.layer == "canopy":
            add("SPREADING_UMBRELLA", 1.0, "H:S %.1f" % ratio)
        if sp.height <= 5 and sp.layer == "sub_canopy":
            add("MULTISTEM_SHRUB", 0.8, "small sub-canopy tree")
        add("DECURRENT_ROUNDED", 0.5, "default broadleaf")
        arch = max(votes.items(), key=lambda kv: (kv[1], kv[0] == "DECURRENT_ROUNDED"))[0]
        conf = votes[arch] / sum(votes.values())

    # --- root feature
    root = _ROOTS.get(sp.binomial) or _ROOTS.get(g) or "none"
    if root == "none":
        if re.search(r"stilt root|stilt-root|with stilt", notes, re.I):
            root = "stilt"
        elif re.search(r"pneumatophore", notes, re.I):
            root = "pneumatophores"
        elif re.search(r"knee root", notes, re.I):
            root = "knee"
        elif re.search(r"buttress", notes, re.I) and sp.height >= 15:
            root = "buttress"
        else:
            m = re.search(r"aerial (prop )?roots", notes, re.I)
            if m and not NEGATION.search(notes[max(0, m.start() - 40):m.start()]) and g == "Ficus":
                root = "prop_roots"
    if root != "none":
        ev.append("root: " + root)

    a = ARCHETYPES[arch]
    droop = 0.0
    if arch in ("EXCURRENT_CONICAL", "PYRAMIDAL_BROADLEAF", "FASTIGIATE_COLUMNAR") and re.search(
            r"pendulous branchlet|drooping (branch|foliage|leader)|nodding leader|strongly drooping|weeping", notes, re.I):
        droop = 0.35
        ev.append("droop boost (pendulous branchlets)")
    foliage = "none_stems" if photosynthetic else a.foliage
    stem = "multi" if photosynthetic and cat == "shrub" else a.stem
    cls = Classification(arch, root, stem, foliage, round(conf, 2), ev, droop, photosynthetic,
                         g in CROWNSHAFT, g in STEMLESS_PALMS)

    if overrides:
        o = overrides.get(sp.id) or overrides.get(sp.scientific.lower())
        if o:
            if o.get("archetype") in ARCHETYPES:
                cls.archetype = o["archetype"]
                cls.stem = ARCHETYPES[cls.archetype].stem
                cls.foliage = "none_stems" if photosynthetic else ARCHETYPES[cls.archetype].foliage
            if o.get("root") in ROOT_FEATURES:
                cls.root = o["root"]
            cls.confidence = 1.0
            cls.evidence.append("manual override")
    return cls


# =============================================================================
# 4. ALLOMETRY
# =============================================================================


@dataclass
class TreeParams:
    """Derived dimensions for one variant (metres)."""

    age: str
    age_frac: float
    height: float
    spread: float
    radius: float
    crown_base: float
    fork_z: float
    dbh: float
    lean_az: float
    lean: float
    asym: float
    trunk_factor: float


def derive_params(sp: Species, cls: Classification, arch: Archetype, age: str, rng: random.Random) -> TreeParams:
    """Allometric rules.

    Height and spread scale with age: H_a = H·f^0.95, S_a = S·f^1.1 (young trees are
    proportionally narrower). DBH follows elastic similarity, DBH = k·0.012·H^1.3
    (McMahon 1973: d ∝ H^1.5 upper bound; 1.3 fits Indian urban trees better), scaled by
    growth rate (slow/dense wood thicker) and genus trunk factors (baobab, kapok)."""
    f = AGE_CLASSES[age]
    H = max(0.05, sp.height * f ** 0.95)
    S = max(0.05, sp.spread * f ** 1.1)
    growth = {"slow": 1.1, "moderate": 1.0, "fast": 0.9}.get(sp.growth, 1.0)
    tf = TRUNK_FACTOR.get(sp.genus, 1.0)
    cb_age = {"sapling": 0.5, "young": 0.75}.get(age, 1.0)
    under = 0.75 if sp.layer == "sub_canopy" and arch.key in ("DECURRENT_ROUNDED", "PYRAMIDAL_BROADLEAF", "OPEN_IRREGULAR") else 1.0
    crown_base = H * arch.crown_base * rng.uniform(0.85, 1.15) * cb_age * under
    if cls.stem == "multi" or arch.builder != "tree":
        dbh = max(0.012, 0.018 * H)
    else:
        dbh = max(0.02, arch.dbh_k * 0.012 * H ** 1.3 * growth * tf)
    fork_z = crown_base + arch.fork * (H - crown_base) if arch.fork >= 0 else -1.0
    return TreeParams(age, f, H, S, S / 2.0, crown_base, fork_z, dbh,
                      rng.uniform(0, TAU), math.radians(rng.uniform(0, arch.lean_max)),
                      rng.uniform(0.04, 0.1), tf)


# =============================================================================
# 5. PHENOLOGY — seasonal states anchored to each species' own leafless window
# =============================================================================


@dataclass
class SeasonState:
    season: str
    months: List[int]
    habit: str
    density: float  # fraction of foliage parts kept (by stable per-part random u)
    lobe_scale: float  # foliage volume scale (leaf envelope expansion)
    max_order: int  # highest branch order drawn (0 trunk … 3 twigs)
    foliage_hex: str
    flower: float  # 0..1 share of flower parts shown
    flower_hex: Optional[str]
    bare: bool
    dead: bool  # palms/herbs: old dead leaves shown
    note: str


FLUSH_RE = re.compile(r"(red|scarlet|crimson|pink|coppery|copper|bronze|silvery|silver|purple|wine|orange)[\w\s,-]{0,30}?(new )?(flush|new growth|young leaves)", re.I)
AUTUMN_RE = re.compile(r"(red|scarlet|crimson|gold|golden|yellow|orange|purple|copper|bronze)[\w\s-]{0,12}autumn|autumn colou?r[\w\s-]{0,6}(red|scarlet|gold|yellow|orange|purple)|turn(s|ing)? (bright |brilliant |deep )?(red|scarlet|orange|yellow|gold)", re.I)


def _largest_cyclic_block(months: List[int]) -> List[int]:
    ms = set(months)
    best: List[int] = []
    for start in sorted(ms):
        if ((start - 2) % 12 + 1) in ms and len(ms) < 12:
            continue
        run, m = [], start
        while m in ms and len(run) < 12:
            run.append(m)
            m = m % 12 + 1
        if len(run) > len(best):
            best = run
    return best


def season_calendar(leafless: List[int]) -> Dict[str, List[int]]:
    """Evergreens: meteorological calendar. Deciduous: winter = the leafless window,
    spring = the 2-month flush after it, autumn = the 2 months of thinning before it."""
    if not leafless:
        return {"spring": [3, 4, 5], "summer": [6, 7, 8], "autumn": [9, 10, 11], "winter": [12, 1, 2]}
    block = _largest_cyclic_block(leafless)[:9]
    start, end = block[0], block[-1]
    spring = [end % 12 + 1, (end + 1) % 12 + 1]
    autumn = [(start - 3) % 12 + 1, (start - 2) % 12 + 1]
    used = set(block) | set(spring) | set(autumn)
    summer = [m for m in range(1, 13) if m not in used] or [spring[-1]]
    return {"spring": spring, "summer": summer, "autumn": autumn, "winter": block}


def phenology(sp: Species, cls: Classification) -> Dict[str, SeasonState]:
    cal = season_calendar(sp.leafless)
    habit = "evergreen" if not sp.leafless else ("brevideciduous" if len(sp.leafless) <= 1 else "deciduous")
    base = sp.foliage_hex
    m = FLUSH_RE.search(sp.notes or "")
    flush = COLOUR_WORDS.get(m.group(1).lower()) if m else None
    spring_hex = mix_hex(base, flush, 0.55) if flush else mix_hex(base, "#b8d77a", 0.35)
    m = AUTUMN_RE.search(sp.notes or "")
    autumn_word = next((g for g in (m.groups() if m else ()) if g and g.lower() in COLOUR_WORDS), None)
    herb = ARCHETYPES[cls.archetype].builder in ("palm", "rosette", "tussock", "peltate", "mat", "bamboo")
    states: Dict[str, SeasonState] = {}
    for season in SEASONS:
        months = cal[season]
        fl = len(set(months) & set(sp.flowering)) / max(1, len(months)) if sp.flower_hex else 0.0
        flower = min(1.0, fl * 1.4) if fl > 0 else 0.0
        if habit == "evergreen":
            # constant massing; only colour shifts (spring flush, slight dry-season dulling)
            hexes = {"spring": spring_hex, "summer": base, "autumn": mix_hex(base, "#8a8a3c", 0.12), "winter": shade_hex(base, 0.92)}
            st = SeasonState(season, months, habit, 1.0, 1.0, 1, hexes[season], flower, sp.flower_hex, False,
                             herb and season in ("autumn", "winter"), "evergreen massing")
        else:
            autumn_hex = mix_hex(base, COLOUR_WORDS[autumn_word.lower()], 0.65) if autumn_word else mix_hex(base, "#b58a3c", 0.55)
            table = {
                "spring": (0.45, 0.72, 3, spring_hex, False, "budding / new flush, open crown"),
                "summer": (1.0, 1.0, 1, base, False, "peak canopy"),
                "autumn": (0.6, 0.9, 2, autumn_hex, False, "thinning, leaf fall under way"),
                "winter": (0.12 if habit == "brevideciduous" else 0.0, 0.8, 3, mix_hex(base, "#9c8a5c", 0.6),
                           habit != "brevideciduous", "leafless skeleton" if habit == "deciduous" else "brief leaf change"),
            }
            d, s, o, hx, bare, note = table[season]
            st = SeasonState(season, months, habit, d, s, o, hx, flower, sp.flower_hex, bare,
                             herb and season in ("autumn", "winter"), note)
        states[season] = st
    return states


# =============================================================================
# 6. PLANT MODEL — typed geometric parts
# =============================================================================


@dataclass
class Tube:
    pts: List[Vec3]
    radii: List[float]


@dataclass
class Ellipsoid:
    center: Vec3
    radii: Vec3
    basis: Tuple[Vec3, Vec3, Vec3]  # right-handed (u, v, w)


@dataclass
class Ribbon:
    pts: List[Vec3]
    lateral: List[Vec3]
    normal: List[Vec3]
    widths: List[float]
    thickness: float


@dataclass
class Prism:
    polygon: List[Vec2]  # CCW in (X, Y)
    origin: Vec3
    X: Vec3
    Y: Vec3
    thickness: float


@dataclass
class Cone:
    base: Vec3
    axis: Vec3
    height: float
    radius: float


@dataclass
class Part:
    """One geometric element. role drives seasonal visibility:
    structure (bark, by order) · green (always) · foliage (density) · flower · dead."""

    kind: str
    role: str
    material: str
    geom: object
    order: int = 0
    u: float = 0.0
    group: int = 0


@dataclass
class PlantModel:
    species: Species
    cls: Classification
    arch: Archetype
    params: TreeParams
    parts: List[Part]
    seed: int
    age: str


class Branch:
    """A skeletal axis: polyline with per-point radii."""

    __slots__ = ("pts", "radii", "order", "kind", "group", "_cum")

    def __init__(self, pts: List[Vec3], radii: List[float], order: int, kind: str = "limb", group: int = 0):
        self.pts, self.radii, self.order, self.kind, self.group = pts, radii, order, kind, group
        cum = [0.0]
        for i in range(1, len(pts)):
            cum.append(cum[-1] + vlen(vsub(pts[i], pts[i - 1])))
        self._cum = cum

    @property
    def length(self) -> float:
        return self._cum[-1]

    @property
    def tip(self) -> Vec3:
        return self.pts[-1]

    def _locate(self, t: float) -> Tuple[int, float]:
        s = clamp(t, 0.0, 1.0) * self.length
        for i in range(1, len(self.pts)):
            if self._cum[i] >= s:
                seg = self._cum[i] - self._cum[i - 1]
                return i, (s - self._cum[i - 1]) / seg if seg > 1e-9 else 0.0
        return len(self.pts) - 1, 1.0

    def point_at(self, t: float) -> Vec3:
        i, f = self._locate(t)
        return vlerp(self.pts[i - 1], self.pts[i], f)

    def dir_at(self, t: float) -> Vec3:
        i, _ = self._locate(t)
        return vnorm(vsub(self.pts[i], self.pts[i - 1]))

    def radius_at(self, t: float) -> float:
        i, f = self._locate(t)
        return lerp(self.radii[i - 1], self.radii[i], f)


class Envelope:
    """Crown envelope r(z, θ): a solid of revolution with seeded asymmetry
    (centre offset + cos θ / cos 2θ lobing), so every crown silhouette is unique."""

    def __init__(self, shape: str, z0: float, z1: float, radius: float, rng: random.Random, asym: float):
        self.shape, self.z0, self.z1, self.R = shape, z0, max(z1, z0 + 0.05), max(radius, 0.05)
        self.dx = rng.uniform(-1, 1) * asym * 0.5 * self.R
        self.dy = rng.uniform(-1, 1) * asym * 0.5 * self.R
        self.a1, self.p1 = rng.uniform(0, asym), rng.uniform(0, TAU)
        self.a2, self.p2 = rng.uniform(0, asym * 0.6), rng.uniform(0, TAU)
        # vertical skew: t' = t^k warps the profile, k<1 obovate/vase (widest high), k>1 ovate/egg (widest low)
        self.k = rng.uniform(0.72, 1.35) if shape in ("ellipsoid", "ogive", "mound") else 1.0

    def profile(self, t: float) -> float:
        if t < 0.0 or t > 1.0:
            return 0.0
        t = t ** self.k
        s = self.shape
        if s == "cone":
            return (1.0 - t) * min(1.0, 0.8 + 2.5 * t)
        if s == "ogive":
            return max(0.0, 1.0 - t ** 1.8) ** 0.5 * (1.0 - 0.35 * t) * min(1.0, 0.55 + 3.0 * t)
        if s == "column":
            return max(0.0, 1.0 - abs(2 * t - 1) ** 4) ** 0.25
        if s == "umbrella":
            u = (t - 0.35) / 0.65 if t >= 0.35 else (t - 0.35) / 0.35
            return max(0.0, 1.0 - abs(u) ** 2.6) ** (1 / 2.6)
        if s == "mound":
            if t < 0.3:
                return 0.8 + 0.2 * t / 0.3
            u = (t - 0.3) / 0.7
            return math.sqrt(max(0.0, 1.0 - u * u))
        u = 2 * t - 1  # ellipsoid
        return math.sqrt(max(0.0, 1.0 - u * u))

    def radius_at(self, z: float, theta: float) -> float:
        t = (z - self.z0) / (self.z1 - self.z0)
        return self.R * self.profile(t) * (1 + self.a1 * math.cos(theta - self.p1) + self.a2 * math.cos(2 * theta - self.p2))

    def inside(self, p: Vec3, margin: float = 0.0) -> bool:
        if p[2] < self.z0 - margin or p[2] > self.z1 + margin:
            return False
        x, y = p[0] - self.dx, p[1] - self.dy
        return math.hypot(x, y) <= self.radius_at(clamp(p[2], self.z0, self.z1), math.atan2(y, x)) + margin

    def exit_distance(self, o: Vec3, d: Vec3, max_dist: float) -> float:
        """Distance along a ray from o to where it leaves the envelope (0 if it never enters)."""
        step = max(self.R, self.z1 - self.z0) / 45.0
        s, last_in = 0.0, (0.0 if self.inside(o) else None)
        while s < max_dist:
            s += step
            if self.inside(vadd(o, vmul(d, s))):
                last_in = s
            elif last_in is not None:
                lo, hi = last_in, s
                for _ in range(8):
                    mid = (lo + hi) / 2
                    if self.inside(vadd(o, vmul(d, mid))):
                        lo = mid
                    else:
                        hi = mid
                return lo
        return last_in or 0.0

    @property
    def center(self) -> Vec3:
        return (self.dx, self.dy, (self.z0 + self.z1) / 2)

    def volume(self) -> float:
        n = 24
        acc = sum(self.profile((i + 0.5) / n) ** 2 for i in range(n)) / n
        return math.pi * self.R ** 2 * (self.z1 - self.z0) * acc

    def surface_points(self, n: int, shrink: float, tmin: float = 0.0, tmax: float = 1.0) -> List[Vec3]:
        """Fibonacci-distributed points on the envelope surface (scaled by shrink)."""
        pts = []
        for i in range(n):
            t = tmin + (tmax - tmin) * (i + 0.5) / n
            th = i * GOLDEN_ANGLE
            z = self.z0 + t * (self.z1 - self.z0)
            r = self.radius_at(z, th) * shrink
            pts.append((self.dx + r * math.cos(th), self.dy + r * math.sin(th), z))
        return pts


def grow(base: Vec3, d0: Vec3, length: float, r0: float, r_tip: float, order: int, steps: int,
         grav: float = 0.0, droop_start: float = 0.5, env: Optional[Envelope] = None,
         clip: bool = False, kind: str = "limb", group: int = 0) -> Branch:
    """Grow an axis in `steps` internodes under gravitropism (+ droop after
    droop_start, - continuous upturn), optionally clipped to the envelope."""
    pts = [base]
    d = vnorm(d0)
    seg = max(length, 0.02) / steps
    bend = grav * 2.2 / steps
    for i in range(1, steps + 1):
        t = i / steps
        if (bend > 0 and t > droop_start) or bend < 0:
            d = vnorm((d[0], d[1], d[2] - bend))
        p = vadd(pts[-1], vmul(d, seg))
        if clip and env is not None and len(pts) >= 2 and not env.inside(p, 0.08 * env.R):
            break
        pts.append(p)
    n = len(pts)
    radii = [max(MIN_RADIUS, lerp(r0, r_tip, i / (n - 1))) for i in range(n)]
    return Branch(pts, radii, order, kind, group)


def fps(cands: List[Vec3], n: int, rng: random.Random, seed_pts: Sequence[Vec3] = ()) -> List[Vec3]:
    """Farthest-point sampling: an even spread of n points from cands."""
    if n <= 0 or not cands:
        return []
    chosen = list(seed_pts)
    dist = [min((vlen(vsub(c, s)) for s in chosen), default=1e9) for c in cands]
    if not chosen:
        i = rng.randrange(len(cands))
        chosen.append(cands[i])
        dist = [vlen(vsub(c, cands[i])) for c in cands]
    out = [chosen[-1]] if not seed_pts else []
    while len(out) < n and max(dist) > 1e-6:
        i = max(range(len(cands)), key=dist.__getitem__)
        out.append(cands[i])
        for j, c in enumerate(cands):
            d = vlen(vsub(c, cands[i]))
            if d < dist[j]:
                dist[j] = d
    return out


def yaw_basis(yaw: float) -> Tuple[Vec3, Vec3, Vec3]:
    return ((math.cos(yaw), math.sin(yaw), 0.0), (-math.sin(yaw), math.cos(yaw), 0.0), UP)


def along_basis(u: Vec3) -> Tuple[Vec3, Vec3, Vec3]:
    """Right-handed basis with u along an axis and w as close to +Z as possible."""
    u = vnorm(u)
    w = vsub(UP, vmul(u, vdot(u, UP)))
    w = vnorm(w, any_perp(u))
    return (u, vcross(w, u), w)


# =============================================================================
# 7. GENERATORS
# =============================================================================

LOD_SETTINGS = {
    "low": {"sphere": (8, 5), "tube": (6, 5, 4, 3), "lobes": 0.65, "blades": 0.5, "tertiary": False, "ring": 8},
    "medium": {"sphere": (10, 6), "tube": (8, 6, 4, 3), "lobes": 1.0, "blades": 1.0, "tertiary": True, "ring": 10},
    "high": {"sphere": (14, 8), "tube": (12, 8, 6, 4), "lobes": 1.4, "blades": 1.4, "tertiary": True, "ring": 14},
}


class Builder:
    """Shared state for all generator families."""

    def __init__(self, sp: Species, cls: Classification, arch: Archetype, p: TreeParams, rng: random.Random, lod: str):
        self.sp, self.cls, self.a, self.p, self.rng, self.lod = sp, cls, arch, p, rng, LOD_SETTINGS[lod]
        self.parts: List[Part] = []

    def add(self, kind: str, role: str, material: str, geom: object, order: int = 0, u: Optional[float] = None, group: int = 0) -> None:
        self.parts.append(Part(kind, role, material, geom, order, self.rng.random() if u is None else u, group))

    def add_branch(self, b: Branch, green: bool = False) -> None:
        radii = [max(r * 1.8, 0.02) for r in b.radii] if green else b.radii  # succulent photosynthetic stems
        self.add(b.kind, "green" if green else "structure", "green_stem" if green else "bark",
                 Tube(b.pts, radii), b.order, 0.0, b.group)

    def ribbon(self, pts: List[Vec3], widths: List[float], thickness: float, roll: float = 0.0) -> Ribbon:
        lat, nor = [], []
        for i, p in enumerate(pts):
            t = vnorm(vsub(pts[min(i + 1, len(pts) - 1)], pts[max(i - 1, 0)]))
            l = vcross(t, UP)
            l = vnorm(l, any_perp(t))
            if roll:
                l = rotate(l, t, roll)
            lat.append(l)
            nor.append(vnorm(vcross(l, t)))
        return Ribbon(pts, lat, nor, widths, thickness)

    def flower_blobs(self, anchors: List[Tuple[Vec3, float]], kind: str, size: float, n: int) -> None:
        if not self.sp.flower_hex or not anchors:
            return
        rng = self.rng
        picks = anchors if len(anchors) <= n else rng.sample(anchors, n)
        for c, r in picks:
            off = direction(rng.uniform(0, TAU), rng.uniform(0.1, 1.2))
            center = vadd(c, vmul(off, r * 0.85))
            s = size * rng.uniform(0.75, 1.2)
            self.add(kind, "flower", "flower", Ellipsoid(center, (s, s, s * 0.8), yaw_basis(rng.uniform(0, TAU))))

    def build(self) -> List[Part]:
        raise NotImplementedError


class TreeBuilder(Builder):
    """Woody trees and shrubs: trunk -> primary limbs -> children (orders 2-3),
    root features, then foliage by topology and flowers."""

    def build(self) -> List[Part]:
        a, p, rng = self.a, self.p, self.rng
        H = p.height
        z0 = -0.05 * H if a.envelope == "mound" else p.crown_base
        self.env = Envelope(a.envelope if a.envelope != "none" else "ellipsoid", z0, H, p.radius, rng, p.asym)
        self.grav = a.gravitropism + self.cls.droop_boost
        green = self.cls.photosynthetic
        trunk: Optional[Branch] = None
        if self.cls.stem == "multi":
            stems = self._multistem()
            for s in stems:
                self.add_branch(s, green)
            primaries = self._children(stems, 1)
        else:
            top = H * 0.97 if a.fork < 0 else max(p.fork_z, 0.4)
            trunk = self._trunk(top, 0.16 if a.fork < 0 else 0.55)
            self.add_branch(trunk, green)
            if a.key == "TIERED_WHORLED":
                primaries = self._tiers(trunk)
            elif a.fork < 0:
                primaries = self._spiral(trunk)
            else:
                primaries = self._scaffolds(trunk)
        for b in primaries:
            self.add_branch(b, green)
        secs = self._children(primaries, 2)
        for b in secs:
            self.add_branch(b, green)
        ters = self._children(secs, 3) if (self.lod["tertiary"] or a.foliage == "sparse_clusters") else self._children(secs[::3], 3)
        for b in ters:
            self.add_branch(b, green)
        self._roots(trunk, primaries)
        tips = [b for b in (ters or secs or primaries)]
        self._foliage(primaries, secs, ters, tips)
        return self.parts

    # --- axes -----------------------------------------------------------------
    def _trunk(self, top: float, floor: float) -> Branch:
        p, rng, H = self.p, self.rng, self.p.height
        n = 7
        r0 = p.dbh / 2.0
        wig_az, wig_amp, phase = rng.uniform(0, TAU), 0.012 * H * rng.uniform(0.3, 1.0), rng.uniform(0, TAU)
        pts, radii = [], []
        for i in range(n):
            f = i / (n - 1)
            z = top * f
            off = math.tan(p.lean) * z
            wig = wig_amp * math.sin(f * math.pi * 1.5 + phase) * f
            pts.append((math.cos(p.lean_az) * off + math.cos(wig_az) * wig, math.sin(p.lean_az) * off + math.sin(wig_az) * wig, z))
            taper = max(floor, (1.0 - z / H) ** self.a.taper) if z < H else floor
            flare = 1.0 + 0.3 * math.exp(-z / (0.5 + 3.0 * r0))
            radii.append(max(MIN_RADIUS * 2, r0 * taper * flare))
        return Branch(pts, radii, 0, "trunk")

    def _trunk_at(self, trunk: Branch, z: float) -> Tuple[Vec3, float]:
        t = clamp(z / max(trunk.tip[2], 1e-6), 0.0, 1.0)
        return trunk.point_at(t), trunk.radius_at(t)

    def _maxd(self) -> float:
        return 2.5 * max(self.p.radius, self.p.height)

    def _spiral(self, trunk: Branch) -> List[Branch]:
        a, p, rng = self.a, self.p, self.rng
        depth = max(0.5, trunk.tip[2] - p.crown_base)
        lo, hi = a.limb_count
        n = int(clamp(round(depth / max(0.55, 0.06 * p.height)), lo, hi))
        out = []
        for i in range(n):
            t = (i + rng.uniform(0.2, 0.8)) / n
            base, r_at = self._trunk_at(trunk, p.crown_base + t * depth * 0.97)
            d = direction(i * GOLDEN_ANGLE + rng.uniform(-0.2, 0.2), math.radians(lerp(a.limb_polar[0], a.limb_polar[1], t) + rng.uniform(-6, 6)))
            L = self.env.exit_distance(base, d, self._maxd()) * rng.uniform(0.85, 1.0)
            if L < 0.2:
                continue
            r0 = max(MIN_RADIUS, r_at * lerp(0.45, 0.3, t))
            out.append(grow(base, d, L, r0, r0 * 0.3, 1, 5, self.grav, a.droop_start))
        return out

    def _tiers(self, trunk: Branch) -> List[Branch]:
        a, p, rng = self.a, self.p, self.rng
        depth = max(0.5, trunk.tip[2] - p.crown_base)
        T = int(clamp(round(depth / (2.0 + 0.06 * p.height)), a.limb_count[0], a.limb_count[1]))
        out = []
        for ti in range(T):
            tt = (ti + 0.5) / T
            base, r_at = self._trunk_at(trunk, p.crown_base + tt * depth * 0.92)
            k = max(3, a.whorl + rng.randint(-1, 1))
            off = ti * GOLDEN_ANGLE
            for j in range(k):
                d = direction(off + j * TAU / k + rng.uniform(-0.15, 0.15),
                              math.radians(lerp(a.limb_polar[0], a.limb_polar[1], tt) + rng.uniform(-4, 4)))
                L = self.env.exit_distance(base, d, self._maxd()) * rng.uniform(0.85, 1.0)
                if L < 0.2:
                    continue
                r0 = max(MIN_RADIUS, r_at * 0.42)
                out.append(grow(base, d, L, r0, r0 * 0.3, 1, 5, self.grav, a.droop_start, group=ti))
        return out

    def _scaffolds(self, trunk: Branch) -> List[Branch]:
        a, p, rng = self.a, self.p, self.rng
        k = rng.randint(*a.limb_count)
        fork = trunk.tip
        r_top = trunk.radii[-1]
        az0 = rng.uniform(0, TAU)
        lo, hi = sorted(a.limb_polar)
        out = []
        for j in range(k):
            d = direction(az0 + j * TAU / k + rng.uniform(-0.3, 0.3), math.radians(rng.uniform(lo, hi)))
            L = self.env.exit_distance(fork, d, self._maxd()) * rng.uniform(0.82, 1.0)
            if L < 0.2:
                L = p.radius * 0.8
            r0 = r_top * clamp(0.85 / math.sqrt(k / 2.0), 0.4, 0.8)
            out.append(grow(fork, d, L, r0, r0 * 0.3, 1, 5, self.grav, a.droop_start))
        # a few lower laterals between crown base and fork
        span = fork[2] - p.crown_base
        for _ in range(rng.randint(0, 3) if span > 1.0 else 0):
            base, r_at = self._trunk_at(trunk, p.crown_base + rng.uniform(0.1, 0.9) * span)
            d = direction(rng.uniform(0, TAU), math.radians(rng.uniform(60, 80)))
            L = self.env.exit_distance(base, d, self._maxd()) * rng.uniform(0.6, 0.85)
            if L > 0.3:
                r0 = max(MIN_RADIUS, r_at * 0.35)
                out.append(grow(base, d, L, r0, r0 * 0.3, 1, 4, self.grav, a.droop_start))
        return out

    def _multistem(self) -> List[Branch]:
        a, p, rng = self.a, self.p, self.rng
        k = rng.randint(*a.limb_count)
        lo, hi = sorted(a.limb_polar) if a.key == "MULTISTEM_SHRUB" else (12.0, 35.0)
        out = []
        for j in range(k):
            az = j * TAU / k + rng.uniform(-0.4, 0.4)
            rb = p.spread * 0.05 * rng.uniform(0.2, 1.0)
            base = (math.cos(az) * rb, math.sin(az) * rb, 0.0)
            d = direction(az, math.radians(rng.uniform(lo, hi)))
            L = self.env.exit_distance(vadd(base, (0, 0, 0.05)), d, self._maxd()) * rng.uniform(0.8, 1.0)
            L = max(L, p.height * 0.5)
            r0 = max(MIN_RADIUS * 1.5, p.dbh / 2.0 * rng.uniform(0.7, 1.0))
            out.append(grow(base, d, L, r0, r0 * 0.35, 0, 5, self.grav, 0.6, kind="stem"))
        return out

    def _children(self, parents: List[Branch], order: int) -> List[Branch]:
        a, rng = self.a, self.rng
        lo, hi = a.child_count
        if order >= 3:
            lo, hi = 1, max(1, hi - 2)
        weeping = a.key == "PENDULOUS_WEEPING"
        out = []
        for par in parents:
            if par.length < 0.5:
                continue
            k = rng.randint(lo, hi)
            for j in range(k):
                t = 0.35 + (j + rng.uniform(0.2, 0.8)) / k * 0.6
                base, pd = par.point_at(t), par.dir_at(t)
                axis = rotate(any_perp(pd), pd, rng.uniform(0, TAU))
                d = rotate(pd, axis, math.radians(rng.uniform(*a.child_angle)))
                if self.grav < 0:
                    d = vnorm(vadd(d, (0.0, 0.0, -self.grav * 0.6)))
                elif weeping:
                    d = vnorm(vadd(d, (0.0, 0.0, -0.25)))
                if a.key == "TIERED_WHORLED":
                    d = vnorm((d[0], d[1], d[2] * 0.35))
                L = par.length * a.length_ratio * rng.uniform(0.75, 1.1) * (1.0 - t * 0.3)
                ex = self.env.exit_distance(base, d, L * 1.5)
                if weeping:  # drapes may hang below the envelope but not reach past it
                    L = min(L, ex * 1.1) if ex > 0 else L * 0.5
                else:
                    L = min(L, ex * 0.95) if ex > 0 else L * 0.4
                if L < 0.2:
                    continue
                r0 = max(MIN_RADIUS, par.radius_at(t) * 0.62)
                out.append(grow(base, d, L, r0, max(MIN_RADIUS, r0 * 0.35), order, 3 if order >= 3 else 4,
                                self.grav, a.droop_start, self.env, clip=not weeping, group=par.group))
        return out

    # --- roots ------------------------------------------------------------------
    def _roots(self, trunk: Optional[Branch], primaries: List[Branch]) -> None:
        feat, p, rng = self.cls.root, self.p, self.rng
        if feat == "none" or trunk is None:
            return
        r_t = trunk.radii[1]
        if feat == "buttress":
            k = rng.randint(3, 5)
            hb, lb = clamp(1.2 + 3.5 * p.dbh, 1.0, 5.0), clamp(1.0 + 3.0 * p.dbh, 1.0, 6.0)
            th = clamp(0.25 * p.dbh, 0.08, 0.35)
            for i in range(k):
                az = i * TAU / k + rng.uniform(-0.3, 0.3)
                X = (math.cos(az), math.sin(az), 0.0)
                poly = [(r_t * 0.6, 0.0), (r_t + lb * rng.uniform(0.8, 1.1), 0.0)]
                x1, y1 = poly[1]
                for s in (0.25, 0.5, 0.75):
                    # concave upper edge: quadratic Bezier from (x1,0) to (r_t*0.6, hb)
                    cx, cy = r_t + lb * 0.3, hb * 0.3
                    bx = (1 - s) ** 2 * x1 + 2 * (1 - s) * s * cx + s * s * r_t * 0.6
                    by = 2 * (1 - s) * s * cy + s * s * hb
                    poly.append((bx, by))
                poly.append((r_t * 0.6, hb))
                self.add("buttress", "structure", "bark", Prism(poly, (0.0, 0.0, 0.0), X, UP, th), 0, 0.0)
        elif feat in ("stilt", "prop_roots"):
            if feat == "stilt":
                k = rng.randint(6, 11)
                h_s = clamp(1.2 + 0.05 * p.height, 1.0, 3.0)
                for i in range(k):
                    az = i * TAU / k + rng.uniform(-0.25, 0.25)
                    start, _ = self._trunk_at(trunk, h_s * rng.uniform(0.55, 1.0))
                    out = (math.cos(az), math.sin(az), 0.0)
                    rr = (1.2 + 0.07 * p.height) * rng.uniform(0.8, 1.3)
                    end = (start[0] + out[0] * rr, start[1] + out[1] * rr, 0.0)
                    ctrl = (start[0] + out[0] * rr * 0.55, start[1] + out[1] * rr * 0.55, start[2] + 0.25)
                    pts = [vadd(vadd(vmul(start, (1 - s) ** 2), vmul(ctrl, 2 * (1 - s) * s)), vmul(end, s * s)) for s in (0, 0.2, 0.4, 0.6, 0.8, 1.0)]
                    rad = clamp(0.1 * p.dbh, 0.025, 0.12)
                    self.add("stilt_root", "structure", "bark", Tube(pts, [rad] * 5 + [rad * 0.7]), 0, 0.0)
            else:
                k = rng.randint(6, 14) if self.a.key == "BANYAN_AERIAL" else rng.randint(3, 6)
                for i in range(k):
                    par = primaries[i % max(1, len(primaries))] if primaries else trunk
                    top = par.point_at(rng.uniform(0.3, 0.85))
                    rad = clamp(0.06 * p.dbh * rng.uniform(0.6, 1.4) + 0.04, 0.04, 0.3)
                    pts = [(top[0] + rng.uniform(-0.1, 0.1) * s, top[1] + rng.uniform(-0.1, 0.1) * s, top[2] * (1 - s)) for s in (0, 0.33, 0.66, 1.0)]
                    self.add("prop_root", "structure", "bark", Tube(pts, [rad * 0.6, rad * 0.8, rad, rad * 1.3]), 0, 0.0)
        elif feat == "pneumatophores":
            k = int(clamp(p.spread * 3, 16, 48) * (0.6 if self.lod["ring"] <= 8 else 1.0))
            for _ in range(k):
                az, rr = rng.uniform(0, TAU), p.radius * math.sqrt(rng.uniform(0.05, 1.0)) * 0.9 + r_t
                h = rng.uniform(0.15, 0.45) * (1.6 if self.sp.genus == "Sonneratia" else 1.0)
                self.add("pneumatophore", "structure", "root", Cone((math.cos(az) * rr, math.sin(az) * rr, 0.0), UP, h, rng.uniform(0.02, 0.045)), 0, 0.0)
        elif feat == "knee":
            k = rng.randint(6, 10)
            for _ in range(k):
                az, rr = rng.uniform(0, TAU), rng.uniform(0.8, 2.2) + r_t
                c = (math.cos(az) * rr, math.sin(az) * rr, 0.0)
                tang = (-math.sin(az), math.cos(az), 0.0)
                w, h = rng.uniform(0.15, 0.3), rng.uniform(0.15, 0.35)
                pts = [vadd(c, vadd(vmul(tang, -w * math.cos(s * math.pi)), (0, 0, h * math.sin(s * math.pi)))) for s in (0.02, 0.25, 0.5, 0.75, 0.98)]
                self.add("knee_root", "structure", "root", Tube(pts, [0.04] * 5), 0, 0.0)

    # --- foliage ------------------------------------------------------------------
    def _lobe_radius(self, n: int) -> float:
        env = self.env
        r = (3 * 1.6 * env.volume() / (4 * math.pi * max(n, 1))) ** (1 / 3)
        return clamp(r, 0.18, 0.45 * max(0.3, min(env.R, (env.z1 - env.z0) / 2) * 1.4))

    def _lobe(self, c: Vec3, r: float, flatten: float, kind: str = "lobe", u: Optional[float] = None, group: int = 0) -> Tuple[Vec3, float]:
        rng = self.rng
        env = self.env
        cc = vlerp(c, env.center, 0.18)
        if not env.inside(cc):
            cc = vlerp(cc, env.center, 0.35)
        radii = (r * rng.uniform(0.85, 1.2), r * rng.uniform(0.85, 1.2), max(0.08, r * flatten * rng.uniform(0.85, 1.15)))
        self.add(kind, "foliage", "foliage", Ellipsoid(cc, radii, yaw_basis(rng.uniform(0, TAU))), 0, u, group)
        return cc, max(radii)

    def _foliage(self, primaries: List[Branch], secs: List[Branch], ters: List[Branch], tips: List[Branch]) -> None:
        a, p, rng, env = self.a, self.p, self.rng, self.env
        topo = self.cls.foliage
        if topo == "none_stems":
            return
        n = max(4, int(round(clamp(6 + 1.1 * p.spread + 0.35 * (env.z1 - env.z0), 8, 48) * a.lobe_factor * self.lod["lobes"])))
        tip_pts = [b.tip for b in tips]
        anchors: List[Tuple[Vec3, float]] = []
        if topo in ("lobe_cluster", "sparse_clusters", "tabular_discs", "curtain", "mound_lobes"):
            sparse = topo == "sparse_clusters"
            dome = topo == "curtain"
            nn = int(n * (0.55 if sparse else 0.6 if dome else 1.0))
            r = self._lobe_radius(nn) * (0.8 if sparse else 1.0)
            tmin = 0.45 if topo == "tabular_discs" else 0.4 if dome else 0.05 if topo == "mound_lobes" else 0.0
            cands = [] if sparse else env.surface_points(nn * 4, 0.78, tmin)
            seeds = fps(tip_pts, min(len(tip_pts), nn // 2 if not sparse else nn), rng)
            picks = seeds + fps(cands, nn - len(seeds), rng, seeds) if cands else seeds
            flat = a.lobe_flatten
            for c in picks:
                if topo == "tabular_discs":
                    anchors.append(self._lobe(c, r * 1.25, 0.45 / 1.25))
                else:
                    anchors.append(self._lobe(c, r, flat))
            if not sparse:
                # 1-3 core lobes keep the summer crown opaque; u≈0 so they persist in autumn
                for _ in range(rng.randint(1, 3)):
                    cz = lerp(env.z0, env.z1, rng.uniform(0.4, 0.6))
                    core = (env.dx + rng.uniform(-0.2, 0.2) * env.R, env.dy + rng.uniform(-0.2, 0.2) * env.R, cz)
                    rc = min(env.R * 0.6, (env.z1 - env.z0) * 0.4)
                    anchors.append(self._lobe(core, rc, min(1.0, flat + 0.1), "core", u=0.02))
            if dome:
                bottom = max(0.5, p.crown_base * rng.uniform(0.35, 0.6))
                drop_tips = [b.tip for b in tips if b.tip[2] < (env.z0 + env.z1) / 2 + 0.5]
                for tp in fps(drop_tips, int(n * 0.9), rng):
                    h = tp[2] - bottom
                    if h < 0.5:
                        continue
                    rr = r * rng.uniform(0.22, 0.32)
                    self.add("drape", "foliage", "foliage", Ellipsoid((tp[0], tp[1], tp[2] - h / 2), (rr, rr, h / 2), yaw_basis(rng.uniform(0, TAU))))
        elif topo == "cone_tiers":
            per = 1 if self.lod["ring"] <= 8 else 2
            for b in primaries:
                if b.length < 0.4:
                    continue
                for k in range(per):
                    t = 0.5 + 0.45 * (k + 1) / (per + 0.5)
                    c = b.point_at(t)
                    L = b.length
                    self.add("lobe", "foliage", "foliage", Ellipsoid(c, (L * 0.32, L * 0.24, max(0.18, L * 0.11)), along_basis(b.dir_at(t))), 0, None)
                    anchors.append((c, L * 0.3))
            depth = env.z1 - env.z0
            # stacked tier discs following the cone profile (layered conifer massing)
            k = int(clamp(depth / (0.16 * env.R + 1.0), 5, 18))
            for i in range(k):
                t = (i + 0.35 + rng.uniform(-0.12, 0.12)) / k
                z = env.z0 + t * depth * 0.9
                rr = max(0.3, env.radius_at(z, rng.uniform(0, TAU)) * rng.uniform(0.68, 0.84))
                off = rr * rng.uniform(0.0, 0.08)
                az = rng.uniform(0, TAU)
                u, v, w = yaw_basis(rng.uniform(0, TAU))
                tilt = math.radians(rng.uniform(-5, 5))
                u = rotate(u, v, tilt)
                w = vcross(u, v)
                self.add("tier", "foliage", "foliage", Ellipsoid((env.dx * (1 - t) + off * math.cos(az), env.dy * (1 - t) + off * math.sin(az), z),
                                                                  (rr, rr * rng.uniform(0.8, 0.97), depth / k * rng.uniform(0.5, 0.66)), (u, v, w)), 0, 0.02 * i / k, i)
            self.add("spire", "foliage", "foliage", Ellipsoid((0.0, 0.0, p.height - depth * 0.1), (env.R * 0.14, env.R * 0.14, depth * 0.13), yaw_basis(0)), 0, 0.01)
        elif topo == "column_lozenge":
            depth = env.z1 - env.z0
            k = int(clamp(depth / (1.4 * env.R) + 2, 3, 8))
            for i in range(k):
                t = (i + 0.5) / k
                z = env.z0 + t * depth
                rr = max(0.25, env.R * env.profile(t) * 0.92)
                self.add("lozenge", "foliage", "foliage", Ellipsoid((env.dx, env.dy, z), (rr, rr * rng.uniform(0.9, 1.05), depth / k * 0.75), yaw_basis(rng.uniform(0, TAU))), 0, 0.03 * i)
                anchors.append(((env.dx, env.dy, z), rr))
            for c in fps(env.surface_points(n * 3, 0.9), max(4, n // 3), rng):
                anchors.append(self._lobe(c, env.R * 0.4, 1.0))
        elif topo == "whorl_discs":
            for b in primaries:
                L = b.length
                c = b.point_at(0.78)
                self.add("disc", "foliage", "foliage", Ellipsoid(c, (L * 0.5, L * 0.38, max(0.2, L * 0.14)), along_basis((b.dir_at(0.78)[0], b.dir_at(0.78)[1], 0.0))), 0, None, b.group)
                anchors.append((c, L * 0.45))
            self.add("tuft", "foliage", "foliage", Ellipsoid((0.0, 0.0, p.height * 0.97), (env.R * 0.2, env.R * 0.2, env.R * 0.12), yaw_basis(0)), 0, 0.02, 99)
        elif topo == "terminal_tufts":
            rr = clamp(0.1 * p.spread, 0.35, 1.4)
            for tp in fps(tip_pts, min(len(tip_pts), 40), rng):
                anchors.append(self._lobe(tp, rr, 0.75))
        # flowers: on leafy lobes (leafy seasons) and on twig tips (bare seasons)
        fsize = clamp(0.03 * p.spread, 0.08, 0.3)
        nflow = int(clamp(len(anchors) * 1.6, 6, 70) * self.lod["lobes"])
        self.flower_blobs(anchors, "flower_leafy", fsize, nflow)
        self.flower_blobs([(tp, 0.1) for tp in tip_pts], "flower_bare", fsize * 0.8, nflow)


class PalmBuilder(Builder):
    """Palms, cycads and distichous rosettes: stem(s) + frond/fan leaves."""

    def build(self) -> List[Part]:
        a, p, rng, sp = self.a, self.p, self.rng, self.sp
        if a.stem == "clump":
            lo, hi = {"Dypsis": (6, 12), "Phoenix": (6, 12), "Arenga": (5, 9)}.get(sp.genus, a.limb_count)
            k = rng.randint(lo, hi)
            for j in range(k):
                az = j * GOLDEN_ANGLE + rng.uniform(-0.3, 0.3)
                rb = 0.0 if j == 0 else p.radius * rng.uniform(0.1, 0.35)
                hf = 1.0 if j == 0 else rng.uniform(0.45, 1.0)
                lean = math.radians(rng.uniform(2, a.lean_max)) if j else math.radians(1)
                self._stem((math.cos(az) * rb, math.sin(az) * rb, 0.0), p.height * hf, az, lean, 0.7 * (0.8 + 0.2 * hf), rng.randint(6, 10), j)
        else:
            lean = p.lean * (4.0 if sp.genus == "Cocos" else 1.0)
            lo, hi = a.limb_count
            self._stem((0.0, 0.0, 0.0), p.height, p.lean_az, lean, 1.0, int(clamp(round(lerp(lo, hi, clamp(p.spread / 12, 0, 1))), lo, hi)), 0)
        return self.parts

    def _stem(self, base: Vec3, h: float, lean_az: float, lean: float, scale: float, nf: int, group: int) -> None:
        a, p, rng, sp, cls = self.a, self.p, self.rng, self.sp, self.cls
        R = p.radius * scale
        fan = a.foliage == "fan_rosette"
        disti = a.foliage == "distichous_fan"
        L = R * (1.15 if not fan else 0.6)
        crown_drop = L * (0.35 if not fan else 0.5)
        stemless = cls.stemless
        top_z = 0.35 if stemless else max(0.5, h - crown_drop) if not disti else max(0.8, h * 0.55)
        d0 = PALM_TRUNK_D.get(sp.genus, 0.12 + 0.012 * p.height) * (0.75 if a.stem == "clump" else 1.0) * (p.age_frac ** 0.5)
        r0 = max(0.03, d0 / 2)
        pts, radii = [], []
        for i in range(7):
            t = i / 6
            off = math.tan(lean) * top_z * t ** 1.6
            pts.append((base[0] + math.cos(lean_az) * off, base[1] + math.sin(lean_az) * off, top_z * t))
            bulge = 1 + (0.3 * math.sin(math.pi * t) ** 2 if sp.genus == "Roystonea" else 0.0)
            radii.append(r0 * bulge * (1.25 if t < 0.1 else 1.0) * (0.92 if t > 0.9 else 1.0))
        if not stemless:
            self.add("stem", "structure", "bark", Tube(pts, radii), 0, 0.0, group)
        top = pts[-1]
        if cls.crownshaft and not stemless:
            sh = clamp(0.12 * h, 0.5, 2.5)
            self.add("crownshaft", "green", "crownshaft", Tube([top, vadd(top, (0, 0, sh))], [r0 * 1.08, r0 * 0.95]), 0, 0.0, group)
            top = vadd(top, (0, 0, sh * 0.9))
        pin_w = {"Caryota": 0.3, "Phoenix": 0.13, "Cocos": 0.15, "Wodyetia": 0.22, "Cycas": 0.14, "Nypa": 0.14}.get(sp.genus, 0.17)
        m = 7 if self.lod["ring"] <= 8 else 9
        phi = rng.uniform(0, TAU)
        for i in range(nf):
            af = i / max(1, nf - 1)
            if disti:
                az = phi + (0 if i % 2 == 0 else math.pi) + rng.uniform(-0.06, 0.06)
                polar = math.radians(lerp(a.limb_polar[0], a.limb_polar[1], (i // 2) / max(1, (nf - 1) // 2)))
            else:
                az = i * GOLDEN_ANGLE + rng.uniform(-0.15, 0.15)
                polar = math.radians(lerp(a.limb_polar[0], a.limb_polar[1], af ** 0.85) + rng.uniform(-6, 6))
            d = direction(az, polar)
            droop = (0.12 + 0.5 * af) * a.gravitropism * 2
            base_pt = vadd(top, (0, 0, -0.15 * af * crown_drop))
            if fan:
                Lp = L * 0.9
                cl = [vadd(vadd(base_pt, vmul(d, Lp * s)), (0, 0, -droop * Lp * s * s)) for s in (0, 0.33, 0.66, 1.0)]
                self.add("petiole", "foliage", "foliage", self.ribbon(cl, [0.06] * 4, 0.02), 0, 0.02 + af * 0.0, group)
                end = cl[-1]
                de = vnorm(vsub(cl[-1], cl[-2]))
                Rf = R * 0.5
                lat = vnorm(vcross(de, UP), any_perp(de))
                v = vnorm(vadd(de, (0, 0, 0.6)))
                w = vnorm(vcross(lat, v))
                v = vcross(w, lat)
                self.add("fan", "foliage", "foliage", Ellipsoid(vadd(end, vmul(v, Rf * 0.75)), (Rf, Rf * 0.9, 0.035), (lat, v, w)), 0, 0.03, group)
            elif sp.genus == "Ravenala":
                Lp = L * 0.55
                cl = [vadd(vadd(base_pt, vmul(d, L * s)), (0, 0, -droop * L * s * s)) for s in [k / (m - 1) for k in range(m)]]
                widths = [0.06 if s < 0.5 else 0.5 * math.sin(math.pi * (s - 0.5) / 0.5) ** 0.5 + 0.02 for s in [k / (m - 1) for k in range(m)]]
                self.add("paddle", "foliage", "foliage", self.ribbon(cl, widths, 0.02, math.pi / 2), 0, 0.03, group)
            else:
                ss = [k / (m - 1) for k in range(m)]
                cl = [vadd(vadd(base_pt, vmul(d, L * s)), (0, 0, -droop * L * s * s)) for s in ss]
                W = L * pin_w
                widths = [max(0.03, W * math.sin(math.pi * clamp(s * 1.05, 0, 1)) ** 0.6) for s in ss]
                self.add("frond", "foliage", "foliage", self.ribbon(cl, widths, 0.015, math.radians(rng.uniform(-12, 12))), 0, 0.03, group)
        # dry-season dead fronds hanging against the stem
        if not stemless and not fan and not disti:
            for j in range(rng.randint(1, 3)):
                az = rng.uniform(0, TAU)
                d = direction(az, math.radians(rng.uniform(150, 165)))
                cl = [vadd(vadd(top, vmul(d, L * 0.8 * s)), (0, 0, 0)) for s in (0, 0.33, 0.66, 1.0)]
                self.add("dead_frond", "dead", "dead_leaf", self.ribbon(cl, [0.04, L * pin_w * 0.6, L * pin_w * 0.5, 0.03], 0.012), 0, 0.0, group)
        # flowers: inflorescences just below the crown
        if sp.flower_hex:
            for j in range(rng.randint(1, 3)):
                az = rng.uniform(0, TAU)
                c = vadd(top, (math.cos(az) * r0 * 2.2, math.sin(az) * r0 * 2.2, -0.3))
                s = clamp(0.08 * R, 0.12, 0.5)
                self.add("inflorescence", "flower", "flower", Ellipsoid(c, (s, s, s * 1.6), yaw_basis(az)), 0, None, group)
                self.parts[-1].kind = "flower_leafy"


class RosetteBuilder(Builder):
    """Pandanus-type branched strap rosettes and ground rosettes (Aloe)."""

    def build(self) -> List[Part]:
        p, rng, sp = self.p, self.rng, self.sp
        tufts: List[Tuple[Vec3, float]] = []
        if sp.category in ("groundcover", "shrub") or p.height < 1.5:
            tufts.append(((0.0, 0.0, 0.02), 1.0))
            thick, width, polar = 0.04, clamp(0.06 * p.height + 0.03, 0.04, 0.1), (15, 70)
        else:
            h1 = p.height * 0.45
            r0 = max(0.05, p.dbh / 2)
            trunk = grow((0.0, 0.0, 0.0), direction(p.lean_az, p.lean), h1, r0, r0 * 0.8, 0, 4)
            self.add_branch(trunk)
            k = rng.randint(2, 4)
            for j in range(k):
                d = direction(j * TAU / k + rng.uniform(-0.3, 0.3), math.radians(rng.uniform(25, 45)))
                b = grow(trunk.tip, d, p.height * rng.uniform(0.35, 0.5), r0 * 0.6, r0 * 0.4, 1, 4, -0.2)
                self.add_branch(b)
                tufts.append((b.tip, 0.8))
            tb = TreeBuilder(self.sp, self.cls, self.a, self.p, rng, "medium")
            tb.parts = self.parts
            tb._roots(trunk, [])
            thick, width, polar = 0.012, 0.07, (20, 125)
        m = 7 if self.lod["ring"] <= 8 else 8
        for c, sc in tufts:
            n = int(rng.randint(12, 18) * self.lod["blades"] ** 0.5)
            L = max(0.3, (p.radius * 0.9 if len(tufts) > 1 else p.height) * sc)
            for i in range(n):
                af = i / max(1, n - 1)
                d = direction(i * GOLDEN_ANGLE, math.radians(lerp(polar[0], polar[1], af)))
                droop = 0.1 + 0.4 * af
                ss = [k / (m - 1) for k in range(m)]
                cl = [vadd(vadd(c, vmul(d, L * s)), (0, 0, -droop * L * s * s)) for s in ss]
                widths = [max(0.004, width * (1 - 0.85 * s)) for s in ss]
                self.add("strap", "foliage", "foliage", self.ribbon(cl, widths, thick), 0, 0.02 + 0.3 * af * 0)
        if sp.flower_hex:
            for c, _ in tufts[:2]:
                s = clamp(0.06 * p.height, 0.06, 0.25)
                self.add("flower_leafy", "flower", "flower", Cone(c, UP, p.height * (0.9 if len(tufts) == 1 else 0.25), s), 0, None)
        return self.parts


class BambooBuilder(Builder):
    def build(self) -> List[Part]:
        p, rng = self.p, self.rng
        n = int(clamp(p.spread * 4, 10, 36) * (0.6 if self.lod["ring"] <= 8 else 1.0))
        rc = 0.18 * p.spread
        d0 = 0.03 + 0.006 * p.height
        for i in range(n):
            az, rr = rng.uniform(0, TAU), rc * math.sqrt(rng.random())
            base = (math.cos(az) * rr, math.sin(az) * rr, 0.0)
            h = p.height * rng.uniform(0.6, 1.0)
            d = direction(az, math.radians(rng.uniform(4, 22)))
            b = grow(base, d, h, d0 / 2, d0 / 5, 0, 7, self.a.gravitropism, 0.5, kind="culm", group=i)
            self.add_branch(b)
            for k in range(rng.randint(3, 5)):
                t = 0.45 + 0.5 * (k + 0.5) / 5
                c = b.point_at(t)
                side = rotate(any_perp(b.dir_at(t)), b.dir_at(t), rng.uniform(0, TAU))
                pl = clamp(p.spread * 0.18, 0.5, 1.6)
                self.add("plume", "foliage", "foliage", Ellipsoid(vadd(c, vmul(side, pl * 0.5)), (pl, 0.35 * pl, 0.3 * pl), along_basis(vadd(b.dir_at(t), vmul(side, 0.8)))), 0, None, i)
        return self.parts


class TussockBuilder(Builder):
    def build(self) -> List[Part]:
        p, rng, sp = self.p, self.rng, self.sp
        reed = sp.category == "aquatic"
        n = int(clamp(40 * p.spread + 10, 18, 90) * self.lod["blades"])
        m = 5 if self.lod["ring"] <= 8 else 6
        width = clamp(0.004 + 0.012 * p.height, 0.004, 0.03)
        for i in range(n):
            az = i * GOLDEN_ANGLE + rng.uniform(-0.2, 0.2)
            rb = p.radius * 0.5 * math.sqrt(rng.random())
            base = (math.cos(az) * rb, math.sin(az) * rb, 0.0)
            lean = rng.uniform(0, 12 if reed else 42)
            d = direction(az, math.radians(lean))
            L = p.height * rng.uniform(0.6, 1.05)
            droop = (lean / 42.0) * 0.6
            ss = [k / (m - 1) for k in range(m)]
            cl = [vadd(vadd(base, vmul(d, L * s)), (0, 0, -droop * L * s * s)) for s in ss]
            self.add("blade", "foliage", "foliage", self.ribbon(cl, [max(0.003, width * (1 - 0.8 * s)) for s in ss], 0.003, rng.uniform(0, math.pi)), 0, None)
        if sp.flower_hex and reed:
            for _ in range(rng.randint(3, 6)):
                az, rb = rng.uniform(0, TAU), p.radius * 0.3 * rng.random()
                c = (math.cos(az) * rb, math.sin(az) * rb, p.height * rng.uniform(0.7, 0.85))
                s = 0.035 if sp.genus == "Typha" else 0.02
                self.add("flower_leafy", "flower", "flower", Tube([c, vadd(c, (0, 0, 0.25))], [s, s]), 0, None)
        return self.parts


class PeltateBuilder(Builder):
    def build(self) -> List[Part]:
        p, rng = self.p, self.rng
        n = rng.randint(*self.a.limb_count)
        for i in range(n):
            az, rb = rng.uniform(0, TAU), p.radius * 0.8 * math.sqrt(rng.random())
            emergent = rng.random() < 0.5
            h = p.height * rng.uniform(0.35, 0.9) if emergent else 0.03
            c = (math.cos(az) * rb, math.sin(az) * rb, h)
            rr = clamp(p.spread * 0.15, 0.12, 0.35) * rng.uniform(0.8, 1.2)
            if emergent:
                self.add("petiole", "foliage", "foliage", Tube([(c[0], c[1], 0.0), c], [0.01, 0.008]), 0, None)
            self.add("pad", "foliage", "foliage", Ellipsoid(c, (rr, rr, 0.02), yaw_basis(rng.uniform(0, TAU))), 0, None)
        for _ in range(2):
            az, rb = rng.uniform(0, TAU), p.radius * 0.6 * rng.random()
            self.add("dead_pad", "dead", "dead_leaf", Ellipsoid((math.cos(az) * rb, math.sin(az) * rb, 0.02), (0.15, 0.15, 0.015), yaw_basis(0)), 0, 0.0)
        if self.sp.flower_hex:
            for _ in range(rng.randint(2, 4)):
                az, rb = rng.uniform(0, TAU), p.radius * 0.5 * rng.random()
                c = (math.cos(az) * rb, math.sin(az) * rb, p.height * rng.uniform(0.8, 1.0))
                self.add("flower_leafy", "flower", "flower", Ellipsoid(c, (0.1, 0.1, 0.13), yaw_basis(0)), 0, None)
        return self.parts


class MatBuilder(Builder):
    def build(self) -> List[Part]:
        p, rng = self.p, self.rng
        n = int(clamp(p.spread * p.spread * 14, 5, 24))
        for i in range(n):
            az, rb = i * GOLDEN_ANGLE, p.radius * 0.8 * math.sqrt((i + 0.5) / n)
            rr = p.radius * clamp(1.6 / math.sqrt(n), 0.25, 0.6)
            h = max(0.02, p.height)
            self.add("mat", "foliage", "foliage", Ellipsoid((math.cos(az) * rb, math.sin(az) * rb, h * 0.5), (rr, rr * rng.uniform(0.8, 1.1), h * 0.55), yaw_basis(rng.uniform(0, TAU))), 0, None)
        anchors = [(pt.geom.center, pt.geom.radii[0]) for pt in self.parts]  # type: ignore[attr-defined]
        self.flower_blobs(anchors, "flower_leafy", clamp(0.1 * p.spread, 0.02, 0.06), 12)
        return self.parts


BUILDERS = {"tree": TreeBuilder, "palm": PalmBuilder, "rosette": RosetteBuilder, "bamboo": BambooBuilder,
            "tussock": TussockBuilder, "peltate": PeltateBuilder, "mat": MatBuilder}


def variant_seed(global_seed: int, sp: Species, age: str) -> int:
    return int(hashlib.sha256(("%d|%s|%s" % (global_seed, sp.id, age)).encode()).hexdigest()[:8], 16)


def build_model(sp: Species, age: str, lod: str, global_seed: int, overrides=None) -> PlantModel:
    cls = classify(sp, overrides)
    arch = ARCHETYPES[cls.archetype]
    seed = variant_seed(global_seed, sp, age)
    rng = random.Random(seed)
    params = derive_params(sp, cls, arch, age, rng)
    parts = BUILDERS[arch.builder](sp, cls, arch, params, rng, lod).build()
    return PlantModel(sp, cls, arch, params, parts, seed, age)


def geometry_signature(model: PlantModel) -> str:
    """Hash of the skeleton + foliage geometry (format- and season-independent)."""
    h = hashlib.sha1()
    for p in model.parts:
        g = p.geom
        q = g.pts[-1] if isinstance(g, (Tube, Ribbon)) else g.center if isinstance(g, Ellipsoid) else g.origin if isinstance(g, Prism) else g.base
        h.update(("%s%.3f,%.3f,%.3f;" % (p.kind[:2], q[0], q[1], q[2])).encode())
    return h.hexdigest()


def season_parts(model: PlantModel, st: SeasonState) -> List[Part]:
    """Seasonal state transition: the same parts, filtered and scaled.
    Foliage keeps parts with u < density, so leaf loss is monotone (autumn ⊂ summer)."""
    out: List[Part] = []
    want_flower = "flower_bare" if st.density < 0.5 else "flower_leafy"
    for p in model.parts:
        if p.role == "structure":
            if p.order <= st.max_order:
                out.append(p)
        elif p.role == "green":
            out.append(p)
        elif p.role == "foliage":
            if p.u < st.density:
                if st.lobe_scale != 1.0 and isinstance(p.geom, Ellipsoid) and p.kind not in ("pad", "fan"):
                    g = p.geom
                    s = st.lobe_scale
                    out.append(Part(p.kind, p.role, p.material, Ellipsoid(g.center, (g.radii[0] * s, g.radii[1] * s, g.radii[2] * s), g.basis), p.order, p.u, p.group))
                else:
                    out.append(p)
        elif p.role == "flower":
            if st.flower > 0 and p.u < st.flower and (p.kind == want_flower or p.kind not in ("flower_bare", "flower_leafy")):
                out.append(p)
        elif p.role == "dead" and st.dead:
            out.append(p)
    return out


def material_hex(part: Part, st: SeasonState) -> str:
    return {"bark": BARK_HEX, "root": "#7d6a55", "foliage": st.foliage_hex, "flower": st.flower_hex or "#ffffff",
            "crownshaft": CROWNSHAFT_HEX, "green_stem": GREEN_STEM_HEX, "dead_leaf": DEAD_HEX}.get(part.material, "#888888")


# =============================================================================
# 8a. 3D REPRESENTATION — closed-shell mesh builder + manifold validation
# =============================================================================


class MeshBuilder:
    """Triangle mesh grouped by material. Every primitive is emitted as a closed,
    consistently oriented (outward) 2-manifold shell; shells may interpenetrate."""

    def __init__(self) -> None:
        self.groups: Dict[str, Tuple[List[Vec3], List[Tuple[int, int, int]]]] = {}
        self.shells = 0

    def _g(self, material: str):
        if material not in self.groups:
            self.groups[material] = ([], [])
        return self.groups[material]

    def sweep(self, material: str, stations: List[Tuple[Vec3, Vec3, Vec3, List[Vec2]]]) -> None:
        """Loft rings (center, X, Y, CCW profile) along X×Y, closed with fan caps."""
        if len(stations) < 2:
            return
        verts, faces = self._g(material)
        n = len(stations[0][3])
        base = len(verts)
        for c, X, Y, prof in stations:
            for (px, py) in prof:
                verts.append((c[0] + X[0] * px + Y[0] * py, c[1] + X[1] * px + Y[1] * py, c[2] + X[2] * px + Y[2] * py))
        rings = len(stations)
        for i in range(rings - 1):
            a0, b0 = base + i * n, base + (i + 1) * n
            for j in range(n):
                j1 = (j + 1) % n
                faces.append((a0 + j, a0 + j1, b0 + j1))
                faces.append((a0 + j, b0 + j1, b0 + j))
        c0 = len(verts)
        verts.append(stations[0][0])
        for j in range(n):
            faces.append((c0, base + (j + 1) % n, base + j))
        c1 = len(verts)
        verts.append(stations[-1][0])
        last = base + (rings - 1) * n
        for j in range(n):
            faces.append((c1, last + j, last + (j + 1) % n))
        self.shells += 1

    def tube(self, material: str, pts: List[Vec3], radii: List[float], sides: int) -> None:
        clean_p, clean_r = [pts[0]], [radii[0]]
        for p, r in zip(pts[1:], radii[1:]):
            if vlen(vsub(p, clean_p[-1])) > 1e-4:
                clean_p.append(p)
                clean_r.append(r)
        if len(clean_p) < 2:
            return
        prof = [(math.cos(TAU * j / sides), math.sin(TAU * j / sides)) for j in range(sides)]
        tangents = []
        for i in range(len(clean_p)):
            a, b = clean_p[max(i - 1, 0)], clean_p[min(i + 1, len(clean_p) - 1)]
            tangents.append(vnorm(vsub(b, a)))
        X = any_perp(tangents[0])
        stations = []
        for i, (c, r) in enumerate(zip(clean_p, clean_r)):
            t = tangents[i]
            if i > 0:
                ax = vcross(tangents[i - 1], t)
                if vlen(ax) > 1e-9:
                    X = rotate(X, ax, math.atan2(vlen(ax), vdot(tangents[i - 1], t)))
                X = vnorm(vsub(X, vmul(t, vdot(X, t))), any_perp(t))
            Y = vcross(t, X)
            r = max(r, MIN_RADIUS * 0.6)
            stations.append((c, X, Y, [(px * r, py * r) for px, py in prof]))
        self.sweep(material, stations)

    def ellipsoid(self, material: str, center: Vec3, radii: Vec3, basis: Tuple[Vec3, Vec3, Vec3], seg: int, rings: int) -> None:
        verts, faces = self._g(material)
        u, v, w = basis
        if vdot(vcross(u, v), w) < 0:
            w = vmul(w, -1)
        a, b, c = radii
        base = len(verts)

        def put(x: float, y: float, z: float) -> None:
            verts.append((center[0] + u[0] * x + v[0] * y + w[0] * z, center[1] + u[1] * x + v[1] * y + w[1] * z,
                          center[2] + u[2] * x + v[2] * y + w[2] * z))

        put(0, 0, c)
        for k in range(1, rings):
            ph = math.pi * k / rings
            for j in range(seg):
                th = TAU * j / seg
                put(a * math.sin(ph) * math.cos(th), b * math.sin(ph) * math.sin(th), c * math.cos(ph))
        put(0, 0, -c)
        north, south = base, len(verts) - 1

        def ring(k: int, j: int) -> int:
            return base + 1 + (k - 1) * seg + (j % seg)

        for j in range(seg):
            faces.append((north, ring(1, j), ring(1, j + 1)))
        for k in range(1, rings - 1):
            for j in range(seg):
                faces.append((ring(k, j), ring(k + 1, j), ring(k + 1, j + 1)))
                faces.append((ring(k, j), ring(k + 1, j + 1), ring(k, j + 1)))
        for j in range(seg):
            faces.append((south, ring(rings - 1, j + 1), ring(rings - 1, j)))
        self.shells += 1

    def ribbon(self, material: str, rb: Ribbon) -> None:
        stations = []
        pts = rb.pts
        for i, c in enumerate(pts):
            t = vnorm(vsub(pts[min(i + 1, len(pts) - 1)], pts[max(i - 1, 0)]))
            X, Y = rb.lateral[i], rb.normal[i]
            if vdot(vcross(X, Y), t) < 0:
                Y = vmul(Y, -1)
            hw, ht = max(rb.widths[i], 0.004) / 2, max(rb.thickness, 0.002) / 2
            stations.append((c, X, Y, [(hw, -ht), (hw, ht), (-hw, ht), (-hw, -ht)]))
        cleaned = [stations[0]] + [s for k, s in enumerate(stations[1:], 1) if vlen(vsub(s[0], stations[k - 1][0])) > 1e-4]
        self.sweep(material, cleaned)

    def prism(self, material: str, pr: Prism) -> None:
        poly = list(pr.polygon)
        area = sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))
        if area < 0:
            poly.reverse()
        Z = vcross(pr.X, pr.Y)
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)
        rel = [(x - cx, y - cy) for x, y in poly]
        o = vadd(pr.origin, vadd(vmul(pr.X, cx), vmul(pr.Y, cy)))
        self.sweep(material, [(vadd(o, vmul(Z, -pr.thickness / 2)), pr.X, pr.Y, rel), (vadd(o, vmul(Z, pr.thickness / 2)), pr.X, pr.Y, rel)])

    def cone(self, material: str, cn: Cone, sides: int) -> None:
        tip = vadd(cn.base, vmul(cn.axis, cn.height))
        self.tube(material, [cn.base, vlerp(cn.base, tip, 0.98)], [cn.radius, cn.radius * 0.06], sides)

    def stats(self) -> Tuple[int, int]:
        return sum(len(v) for v, _ in self.groups.values()), sum(len(f) for _, f in self.groups.values())


def build_mesh(parts: List[Part], st: SeasonState, lod: str) -> MeshBuilder:
    L = LOD_SETTINGS[lod]
    mb = MeshBuilder()
    for p in parts:
        mat = material_hex(p, st)
        g = p.geom
        if isinstance(g, Tube):
            mb.tube(mat, g.pts, g.radii, L["tube"][min(p.order, 3)] if p.kind not in ("blade", "stilt_root", "prop_root") else max(4, L["tube"][2]))
        elif isinstance(g, Ellipsoid):
            seg, rings = L["sphere"]
            if p.role == "flower" or p.kind in ("pad", "dead_pad"):
                seg, rings = max(6, seg - 4), max(4, rings - 2)
            mb.ellipsoid(mat, g.center, g.radii, g.basis, seg, rings)
        elif isinstance(g, Ribbon):
            mb.ribbon(mat, g)
        elif isinstance(g, Prism):
            mb.prism(mat, g)
        elif isinstance(g, Cone):
            mb.cone(mat, g, 5 if lod != "high" else 8)
    return mb


def check_manifold(mb: MeshBuilder) -> List[str]:
    """Every directed edge must occur exactly once and its reverse exactly once
    (closed, consistently oriented 2-manifold shells); no degenerate triangles."""
    problems = []
    for mat, (verts, faces) in mb.groups.items():
        edges: Dict[Tuple[int, int], int] = {}
        degenerate = 0
        for a, b, c in faces:
            if a == b or b == c or a == c:
                degenerate += 1
                continue
            n = vcross(vsub(verts[b], verts[a]), vsub(verts[c], verts[a]))
            if vlen(n) < 1e-14:
                degenerate += 1
            for e in ((a, b), (b, c), (c, a)):
                edges[e] = edges.get(e, 0) + 1
        dup = sum(1 for k in edges.values() if k > 1)
        open_ = sum(1 for (a, b) in edges if (b, a) not in edges)
        nan = sum(1 for v in verts if any(x != x for x in v))
        if dup or open_ or degenerate or nan:
            problems.append("%s: %d duplicate edges, %d boundary edges, %d degenerate faces, %d NaN" % (mat, dup, open_, degenerate, nan))
    return problems


def vertex_normals(verts: List[Vec3], faces: List[Tuple[int, int, int]]) -> List[Vec3]:
    acc = [[0.0, 0.0, 0.0] for _ in verts]
    for a, b, c in faces:
        n = vcross(vsub(verts[b], verts[a]), vsub(verts[c], verts[a]))
        for i in (a, b, c):
            acc[i][0] += n[0]
            acc[i][1] += n[1]
            acc[i][2] += n[2]
    return [vnorm((x, y, z)) for x, y, z in acc]


# =============================================================================
# 8b. 2D REPRESENTATION — plan and elevation vector blocks
# =============================================================================


@dataclass
class Item:
    layer: str
    kind: str  # polyline | circle
    pts: List[Vec2]
    closed: bool = False
    widths: Optional[List[float]] = None
    radius: float = 0.0
    fill: Optional[str] = None


class Drawing:
    """A planar block: items on named layers, base point at (0, 0)."""

    def __init__(self, view: str) -> None:
        self.view = view
        self.items: List[Item] = []

    def poly(self, layer: str, pts: List[Vec2], closed: bool = False, widths: Optional[List[float]] = None, fill: Optional[str] = None) -> None:
        if len(pts) >= 2:
            self.items.append(Item(layer, "polyline", pts, closed, widths, 0.0, fill))

    def circle(self, layer: str, c: Vec2, r: float, fill: Optional[str] = None) -> None:
        self.items.append(Item(layer, "circle", [c], radius=r, fill=fill))

    def bounds(self) -> Tuple[float, float, float, float]:
        xs, ys = [0.0], [0.0]
        for it in self.items:
            if it.kind == "circle":
                (x, y), r = it.pts[0], it.radius
                xs += [x - r, x + r]
                ys += [y - r, y + r]
            else:
                xs += [p[0] for p in it.pts]
                ys += [p[1] for p in it.pts]
        return min(xs), min(ys), max(xs), max(ys)


LAYERS = {  # name: (DXF ACI colour, linetype, SVG stroke)
    "BH_CROWN": (94, "CONTINUOUS", "#2f5f36"),
    "BH_CROWN_WINTER": (8, "DASHED", "#8a8a80"),
    "BH_TRUNK": (34, "CONTINUOUS", "#5a4633"),
    "BH_LIMB": (32, "CONTINUOUS", "#6e5a47"),
    "BH_STEM_GREEN": (3, "CONTINUOUS", "#5f8a4a"),
    "BH_FROND": (92, "CONTINUOUS", "#3f6b3a"),
    "BH_ROOT": (36, "CONTINUOUS", "#7d6a55"),
    "BH_FLOWER": (6, "CONTINUOUS", "#b0306f"),
    "BH_SETBACK": (1, "DASHED", "#b4432f"),
    "BH_GROUND": (8, "CONTINUOUS", "#9a9a90"),
}


def _proj_matrix(view: str) -> Tuple[Vec3, Vec3]:
    return ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0)) if view == "plan" else ((1.0, 0.0, 0.0), (0.0, 0.0, 1.0))


def _p2(p: Vec3, view: str) -> Vec2:
    return (p[0], p[1]) if view == "plan" else (p[0], p[2])


def ellipse_2d(e: Ellipsoid, view: str) -> Tuple[Vec2, Tuple[float, float, float]]:
    """Exact orthographic projection of an ellipsoid: centre and Q = A·Aᵀ (2×2),
    boundary = {c + Q d / sqrt(dᵀ Q d)}."""
    P = _proj_matrix(view)
    cols = [vmul(e.basis[i], e.radii[i]) for i in range(3)]
    A = [[vdot(P[r], cols[k]) for k in range(3)] for r in range(2)]
    qa = sum(A[0][k] * A[0][k] for k in range(3)) + 1e-9
    qb = sum(A[0][k] * A[1][k] for k in range(3))
    qc = sum(A[1][k] * A[1][k] for k in range(3)) + 1e-9
    return _p2(e.center, view), (qa, qb, qc)


def ellipse_outline(c: Vec2, Q: Tuple[float, float, float], n: int = 20) -> List[Vec2]:
    qa, qb, qc = Q
    out = []
    for i in range(n):
        al = TAU * i / n
        dx, dy = math.cos(al), math.sin(al)
        qx, qy = qa * dx + qb * dy, qb * dx + qc * dy
        den = math.sqrt(max(1e-12, dx * qx + dy * qy))
        out.append((c[0] + qx / den, c[1] + qy / den))
    return out


def _inv2(Q: Tuple[float, float, float]) -> Tuple[float, float, float]:
    qa, qb, qc = Q
    det = qa * qc - qb * qb
    det = det if abs(det) > 1e-12 else 1e-12
    return (qc / det, -qb / det, qa / det)


def radial_outline(ells: List[Tuple[Vec2, Tuple[float, float, float]]], center: Vec2, n: int = 96) -> List[Vec2]:
    """Union boundary of ellipses by ray casting from a centre (star-shaped crown outline)."""
    inv = [(c, _inv2(Q)) for c, Q in ells]
    radii = []
    for i in range(n):
        be = TAU * i / n
        d = (math.cos(be), math.sin(be))
        best = 0.0
        for c, (ia, ib, ic) in inv:
            wx, wy = center[0] - c[0], center[1] - c[1]
            A = ia * d[0] * d[0] + 2 * ib * d[0] * d[1] + ic * d[1] * d[1]
            B = 2 * (ia * d[0] * wx + ib * (d[0] * wy + d[1] * wx) + ic * d[1] * wy)
            C = ia * wx * wx + 2 * ib * wx * wy + ic * wy * wy - 1
            disc = B * B - 4 * A * C
            if disc >= 0 and A > 0:
                s = (-B + math.sqrt(disc)) / (2 * A)
                best = max(best, s)
        radii.append(best)
    for i in range(n):  # patch gaps between separated lobes
        if radii[i] <= 1e-6:
            radii[i] = max(radii[(i - 1) % n], radii[(i + 1) % n]) * 0.9
    return [(center[0] + radii[i] * math.cos(TAU * i / n), center[1] + radii[i] * math.sin(TAU * i / n)) for i in range(n)]


def column_silhouettes(ells: List[Tuple[Vec2, Tuple[float, float, float]]], cols: int = 90) -> List[List[Vec2]]:
    """Elevation silhouette(s): per x column, the union's vertical extent; runs of
    covered columns become separate closed polygons (separates tiers and gaps)."""
    if not ells:
        return []
    ext = []
    for c, Q in ells:
        hw = math.sqrt(Q[0])
        ext.append((c[0] - hw, c[0] + hw))
    x0, x1 = min(e[0] for e in ext), max(e[1] for e in ext)
    inv = [(c, _inv2(Q)) for c, Q in ells]
    samples = []
    for i in range(cols + 1):
        x = x0 + (x1 - x0) * i / cols
        lo, hi = None, None
        for c, (ia, ib, ic) in inv:
            dx = x - c[0]
            A, B, C = ic, 2 * ib * dx, ia * dx * dx - 1
            disc = B * B - 4 * A * C
            if disc < 0:
                continue
            sq = math.sqrt(disc)
            z1, z2 = c[1] + (-B - sq) / (2 * A), c[1] + (-B + sq) / (2 * A)
            lo = z1 if lo is None else min(lo, z1)
            hi = z2 if hi is None else max(hi, z2)
        samples.append((x, lo, hi))
    polys, run = [], []
    for s in samples + [(0, None, None)]:
        if s[1] is None:
            if len(run) >= 2:
                polys.append([(x, h) for x, _, h in run] + [(x, l) for x, l, _ in reversed(run)])
            run = []
        else:
            run.append(s)
    return polys


def build_drawing(model: PlantModel, parts: List[Part], st: SeasonState, view: str) -> Drawing:
    """Plan: crown boundary, trunk cross-section, primary-limb projections, flowers,
    setback circle. Elevation: crown silhouette(s), trunk profile, limbs, ground."""
    dw = Drawing(view)
    sp, p = model.species, model.params
    fol = [pt for pt in parts if pt.role == "foliage" and isinstance(pt.geom, Ellipsoid)]
    fronds = [pt for pt in parts if isinstance(pt.geom, Ribbon) and pt.role in ("foliage", "dead")]
    crown_layer = "BH_CROWN" if not st.bare else "BH_CROWN_WINTER"
    fill = st.foliage_hex
    ells = [ellipse_2d(pt.geom, view) for pt in fol]  # type: ignore[arg-type]

    if view == "plan":
        if ells and model.arch.builder in ("tree", "mat", "bamboo"):
            wsum = sum(Q[0] + Q[2] for _, Q in ells)
            cen = (sum(c[0] * (Q[0] + Q[2]) for c, Q in ells) / wsum, sum(c[1] * (Q[0] + Q[2]) for c, Q in ells) / wsum)
            dw.poly(crown_layer, radial_outline(ells, cen), True, fill=fill)
        elif ells:
            for c, Q in ells:
                dw.poly("BH_FROND", ellipse_outline(c, Q, 18), True, fill=fill)
        if st.bare and model.arch.builder == "tree":
            tips = [_p2(pt.geom.pts[-1], view) for pt in parts if isinstance(pt.geom, Tube) and pt.order >= 1]  # type: ignore[attr-defined]
            if len(tips) >= 3:
                hull = _convex_hull(tips)
                dw.poly("BH_CROWN_WINTER", hull, True)
    else:
        groups: Dict[int, list] = {}
        for pt, e in zip(fol, ells):
            groups.setdefault(pt.group if model.arch.key in ("TIERED_WHORLED", "BAMBOO_CLUMP", "PALM_CLUSTERING") else 0, []).append(e)
        if model.arch.builder in ("tree", "mat", "bamboo"):
            for g in sorted(groups):
                for poly in column_silhouettes(groups[g]):
                    dw.poly(crown_layer, poly, True, fill=fill)
        else:
            for c, Q in ells:
                dw.poly("BH_FROND", ellipse_outline(c, Q, 18), True, fill=fill)
        dw.poly("BH_GROUND", [(-p.radius - 1.0, 0.0), (p.radius + 1.0, 0.0)])

    for pt in fronds:
        g = pt.geom
        left = [_p2(vadd(c, vmul(l, w / 2)), view) for c, l, w in zip(g.pts, g.lateral, g.widths)]  # type: ignore[attr-defined]
        right = [_p2(vsub(c, vmul(l, w / 2)), view) for c, l, w in zip(g.pts, g.lateral, g.widths)]  # type: ignore[attr-defined]
        dw.poly("BH_FROND", left + right[::-1], True, fill=DEAD_HEX if pt.role == "dead" else fill)

    for pt in parts:
        g = pt.geom
        if isinstance(g, Tube) and pt.role in ("structure", "green"):
            if pt.kind in ("trunk", "stem", "culm", "crownshaft"):
                if view == "plan":
                    if pt.kind != "crownshaft":
                        dw.circle("BH_TRUNK", _p2(g.pts[0], view), g.radii[min(1, len(g.radii) - 1)], fill=BARK_HEX)
                else:
                    dw.poly("BH_TRUNK", _tube_outline(g, view), True,
                            fill=CROWNSHAFT_HEX if pt.kind == "crownshaft" else GREEN_STEM_HEX if pt.role == "green" else BARK_HEX)
            elif pt.kind in ("stilt_root", "prop_root", "knee_root"):
                dw.poly("BH_ROOT", [_p2(q, view) for q in g.pts], False, [r * 2 for r in g.radii])
            elif pt.role == "green":
                dw.poly("BH_STEM_GREEN", [_p2(q, view) for q in g.pts], False, [r * 2 for r in g.radii])
            elif pt.order == 1 or (st.bare and pt.order <= 3) or (pt.order == 2 and st.density < 0.7):
                dw.poly("BH_LIMB", [_p2(q, view) for q in g.pts], False, [r * 2 for r in g.radii])
        elif isinstance(g, Prism):
            Z = vcross(g.X, g.Y)
            pts3 = [vadd(g.origin, vadd(vmul(g.X, x), vmul(g.Y, y))) for x, y in g.polygon]
            if view == "plan":
                a = [vadd(q, vmul(Z, g.thickness / 2)) for q in pts3[:2]]
                b = [vadd(q, vmul(Z, -g.thickness / 2)) for q in pts3[:2]]
                dw.poly("BH_ROOT", [_p2(q, view) for q in a + b[::-1]], True, fill=BARK_HEX)
            else:
                dw.poly("BH_ROOT", [_p2(q, view) for q in pts3], True, fill=BARK_HEX)
        elif isinstance(g, Cone):
            if view == "plan":
                dw.circle("BH_ROOT", _p2(g.base, view), g.radius)
            else:
                b = _p2(g.base, view)
                dw.poly("BH_ROOT", [(b[0] - g.radius, b[1]), (b[0], b[1] + g.height), (b[0] + g.radius, b[1])], True)
        elif pt.role == "flower":
            c = g.center if isinstance(g, Ellipsoid) else g.pts[0] if isinstance(g, Tube) else g.base  # type: ignore[attr-defined]
            r = g.radii[0] if isinstance(g, Ellipsoid) else 0.08
            dw.circle("BH_FLOWER", _p2(c, view), r, fill=st.flower_hex)
    if view == "plan":
        sb = sp.min_setback if sp.min_setback is not None else (0.5 * sp.spread if model.arch.builder == "tree" else 0.0)
        if sb and sb > 0:
            dw.circle("BH_SETBACK", (0.0, 0.0), sb * (p.age_frac ** 0.5))
    return dw


def _tube_outline(g: Tube, view: str) -> List[Vec2]:
    pts = [_p2(q, view) for q in g.pts]
    left, right = [], []
    for i, (x, y) in enumerate(pts):
        a, b = pts[max(i - 1, 0)], pts[min(i + 1, len(pts) - 1)]
        tx, ty = b[0] - a[0], b[1] - a[1]
        l = math.hypot(tx, ty) or 1.0
        nx, ny = -ty / l, tx / l
        r = g.radii[i]
        left.append((x + nx * r, y + ny * r))
        right.append((x - nx * r, y - ny * r))
    return left + right[::-1]


def _convex_hull(pts: List[Vec2]) -> List[Vec2]:
    pts = sorted(set(pts))
    if len(pts) < 3:
        return pts

    def cr(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cr(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cr(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


# =============================================================================
# 9. WRITERS
# =============================================================================


def block_name(sp: Species, season: str, view: str, age: str) -> str:
    suffix = "" if age == "mature" else "_" + age.upper()
    return "BH%03d_%s_%s_%s%s" % (sp.index, sp.code, season.upper(), "PLAN" if view == "plan" else "ELEV", suffix)


# --- SVG ---------------------------------------------------------------------------


def svg_sheet(model: PlantModel, states: Dict[str, SeasonState], drawings: Dict[Tuple[str, str], Drawing], seasons: Sequence[str]) -> str:
    sp, cls, a, p = model.species, model.cls, model.arch, model.params
    cw, ph, eh, top = 250, 250, 300, 92
    width = cw * len(seasons) + 20
    height = top + ph + eh + 40
    span = max(p.spread + 2.5, 3.0)
    scale = min((cw - 20) / span, (eh - 40) / max(p.height + 1.5, 1.0))
    out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" font-family="Helvetica,Arial,sans-serif">' % (width, height, width, height),
           '<rect width="100%" height="100%" fill="#fbfbf8"/>',
           '<text x="16" y="28" font-size="17" font-weight="600" fill="#1c1f1c">%03d · %s</text>' % (sp.index, _esc(sp.common)),
           '<text x="16" y="47" font-size="13" font-style="italic" fill="#545a54">%s</text>' % _esc(sp.scientific),
           '<text x="16" y="67" font-size="11.5" fill="#545a54">%s · %s · root: %s · stem: %s · H %.1f m · S %.1f m · DBH %.2f m · %s · confidence %.2f</text>' % (
               _esc(a.label), _esc(a.branching), cls.root, cls.stem, p.height, p.spread, p.dbh, states["summer"].habit, cls.confidence),
           '<text x="16" y="83" font-size="10.5" fill="#8a908a">seed %d · %s · foliage: %s</text>' % (model.seed, p.age, cls.foliage)]
    for i, season in enumerate(seasons):
        st = states[season]
        x0 = 10 + i * cw
        out.append('<text x="%d" y="%d" font-size="12" font-weight="600" fill="#1c1f1c">%s</text>' % (x0 + 8, top + 12, season.capitalize()))
        out.append('<text x="%d" y="%d" font-size="10" fill="#8a908a">%s · %s</text>' % (x0 + 8, top + 25, _months_label(st.months), _esc(st.note)))
        for view, oy, hh in (("plan", top + 30, ph - 30), ("elevation", top + ph, eh)):
            dw = drawings[(season, view)]
            cx = x0 + cw / 2
            cy = oy + hh / 2 if view == "plan" else oy + hh - 24
            out.append(_svg_drawing(dw, cx, cy, scale))
    out.append('<text x="16" y="%d" font-size="10" fill="#8a908a">Plan (top) and elevation (bottom) at one scale · 1 m = %.1f px · Bhoomi tree blocks v%s</text>' % (height - 12, scale, __version__))
    out.append("</svg>")
    return "\n".join(out)


def _svg_drawing(dw: Drawing, cx: float, cy: float, s: float) -> str:
    def P(pt: Vec2) -> str:
        return "%.1f,%.1f" % (cx + pt[0] * s, cy - pt[1] * s)

    parts = []
    order = ["BH_GROUND", "BH_SETBACK", "BH_ROOT", "BH_TRUNK", "BH_CROWN", "BH_FROND", "BH_CROWN_WINTER", "BH_LIMB", "BH_STEM_GREEN", "BH_FLOWER"]
    for layer in order:
        stroke = LAYERS[layer][2]
        dash = ' stroke-dasharray="4 3"' if LAYERS[layer][1] == "DASHED" else ""
        for it in dw.items:
            if it.layer != layer:
                continue
            if it.kind == "circle":
                fill = it.fill or "none"
                op = ' fill-opacity="0.9"' if it.fill else ""
                parts.append('<circle cx="%.1f" cy="%.1f" r="%.2f" fill="%s"%s stroke="%s" stroke-width="0.6"%s/>' % (
                    cx + it.pts[0][0] * s, cy - it.pts[0][1] * s, max(0.6, it.radius * s), fill, op, stroke, dash))
            elif it.widths and layer in ("BH_LIMB", "BH_ROOT", "BH_STEM_GREEN") and not it.closed:
                for k in range(len(it.pts) - 1):
                    w = max(0.5, (it.widths[k] + it.widths[k + 1]) / 2 * s)
                    parts.append('<line x1="%.1f" y1="%.1f" x2="%.1f" y2="%.1f" stroke="%s" stroke-width="%.2f" stroke-linecap="round"/>' % (
                        cx + it.pts[k][0] * s, cy - it.pts[k][1] * s, cx + it.pts[k + 1][0] * s, cy - it.pts[k + 1][1] * s, stroke, w))
            else:
                tag = "polygon" if it.closed else "polyline"
                fill = it.fill if (it.fill and it.closed) else "none"
                fo = "0.55" if layer in ("BH_CROWN", "BH_FROND") else "0.95"
                parts.append('<%s points="%s" fill="%s" fill-opacity="%s" stroke="%s" stroke-width="0.8"%s stroke-linejoin="round"/>' % (
                    tag, " ".join(P(q) for q in it.pts), fill, fo, stroke, dash))
    return "\n".join(parts)


def _months_label(ms: List[int]) -> str:
    if not ms:
        return "—"
    names = [MONTH_NAMES[m - 1].capitalize() for m in ms]
    return names[0] if len(names) == 1 else "%s–%s" % (names[0], names[-1])


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


# --- DXF (R12 ASCII, blocks) -----------------------------------------------------------


def dxf_block(name: str, dw: Drawing) -> str:
    out = ["0", "BLOCK", "8", "0", "2", name, "70", "0", "10", "0.0", "20", "0.0", "30", "0.0", "3", name, "1", ""]
    for it in dw.items:
        if it.kind == "circle":
            out += ["0", "CIRCLE", "8", it.layer, "10", "%.4f" % it.pts[0][0], "20", "%.4f" % it.pts[0][1], "30", "0.0", "40", "%.4f" % max(it.radius, 0.005)]
        else:
            out += ["0", "POLYLINE", "8", it.layer, "66", "1", "10", "0.0", "20", "0.0", "30", "0.0", "70", "1" if it.closed else "0"]
            for k, (x, y) in enumerate(it.pts):
                out += ["0", "VERTEX", "8", it.layer, "10", "%.4f" % x, "20", "%.4f" % y, "30", "0.0"]
                if it.widths:
                    w0 = it.widths[k]
                    w1 = it.widths[min(k + 1, len(it.widths) - 1)]
                    out += ["40", "%.4f" % w0, "41", "%.4f" % w1]
            out += ["0", "SEQEND", "8", it.layer]
    out += ["0", "ENDBLK", "8", "0"]
    return "\n".join(out)


def write_dxf(path: str, blocks: List[Tuple[str, str]], layout: List[Tuple[str, float, float]], labels: List[Tuple[str, float, float, float]]) -> None:
    lt = ["0", "TABLE", "2", "LTYPE", "70", "2",
          "0", "LTYPE", "2", "CONTINUOUS", "70", "0", "3", "Solid line", "72", "65", "73", "0", "40", "0.0",
          "0", "LTYPE", "2", "DASHED", "70", "0", "3", "__ __ __", "72", "65", "73", "2", "40", "0.75", "49", "0.5", "49", "-0.25",
          "0", "ENDTAB"]
    la = ["0", "TABLE", "2", "LAYER", "70", str(len(LAYERS) + 1), "0", "LAYER", "2", "0", "70", "0", "62", "7", "6", "CONTINUOUS"]
    for name, (aci, ltype, _) in LAYERS.items():
        la += ["0", "LAYER", "2", name, "70", "0", "62", str(aci), "6", ltype]
    la += ["0", "ENDTAB"]
    st = ["0", "TABLE", "2", "STYLE", "70", "1", "0", "STYLE", "2", "STANDARD", "70", "0", "40", "0.0", "41", "1.0", "50", "0.0", "71", "0", "42", "2.5", "3", "txt", "4", "", "0", "ENDTAB"]
    with open(path, "w", encoding="ascii", errors="replace", newline="\r\n") as fh:
        fh.write("\n".join(["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1009", "0", "ENDSEC",
                            "0", "SECTION", "2", "TABLES"] + lt + la + st + ["0", "ENDSEC", "0", "SECTION", "2", "BLOCKS"]))
        for _, text in blocks:
            fh.write("\n" + text)
        fh.write("\n" + "\n".join(["0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"]))
        for name, x, y in layout:
            fh.write("\n" + "\n".join(["0", "INSERT", "8", "0", "2", name, "10", "%.3f" % x, "20", "%.3f" % y, "30", "0.0"]))
        for text, x, y, h in labels:
            fh.write("\n" + "\n".join(["0", "TEXT", "8", "0", "10", "%.3f" % x, "20", "%.3f" % y, "30", "0.0", "40", "%.3f" % h, "1", text]))
        fh.write("\n" + "\n".join(["0", "ENDSEC", "0", "EOF"]) + "\n")


# --- GLB (glTF 2.0 binary; one scene per season) ----------------------------------------------


def to_y_up(v: Vec3) -> Vec3:
    return (v[0], v[2], -v[1])


def write_glb(path: str, scenes: List[Tuple[str, MeshBuilder, dict]], default_scene: int, extras: dict) -> None:
    bin_chunks: List[bytes] = []
    offset = 0
    buffer_views, accessors, meshes, nodes, gscenes = [], [], [], [], []
    materials: Dict[str, int] = {}
    mat_list = []

    def push(data: bytes, target: Optional[int]) -> int:
        nonlocal offset
        pad = (-len(data)) % 4
        bin_chunks.append(data + b"\x00" * pad)
        bv = {"buffer": 0, "byteOffset": offset, "byteLength": len(data)}
        if target:
            bv["target"] = target
        buffer_views.append(bv)
        offset += len(data) + pad
        return len(buffer_views) - 1

    for name, mb, node_extras in scenes:
        prims = []
        for hexcol, (verts, faces) in mb.groups.items():
            if not faces:
                continue
            if hexcol not in materials:
                r, g, b = hex_to_rgb(hexcol)
                materials[hexcol] = len(mat_list)
                mat_list.append({"name": "bh_" + hexcol.lstrip("#"), "pbrMetallicRoughness": {"baseColorFactor": [r, g, b, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.9}})
            yv = [to_y_up(v) for v in verts]
            normals = [to_y_up(n) for n in vertex_normals(verts, faces)]
            pos = struct.pack("<%df" % (3 * len(yv)), *[c for v in yv for c in v])
            nor = struct.pack("<%df" % (3 * len(normals)), *[c for v in normals for c in v])
            big = len(yv) > 65535
            idx = struct.pack("<%d%s" % (3 * len(faces), "I" if big else "H"), *[i for f in faces for i in f])
            bv_p, bv_n, bv_i = push(pos, 34962), push(nor, 34962), push(idx, 34963)
            mn = [min(v[k] for v in yv) for k in range(3)]
            mx = [max(v[k] for v in yv) for k in range(3)]
            accessors.append({"bufferView": bv_p, "componentType": 5126, "count": len(yv), "type": "VEC3", "min": mn, "max": mx})
            accessors.append({"bufferView": bv_n, "componentType": 5126, "count": len(yv), "type": "VEC3"})
            accessors.append({"bufferView": bv_i, "componentType": 5125 if big else 5123, "count": 3 * len(faces), "type": "SCALAR"})
            prims.append({"attributes": {"POSITION": len(accessors) - 3, "NORMAL": len(accessors) - 2}, "indices": len(accessors) - 1, "material": materials[hexcol]})
        meshes.append({"name": name, "primitives": prims or []})
        nodes.append({"name": name, "mesh": len(meshes) - 1, "extras": node_extras})
        gscenes.append({"name": name, "nodes": [len(nodes) - 1]})
    meshes_ok = [m for m in meshes if m["primitives"]]
    if len(meshes_ok) != len(meshes):  # glTF forbids empty meshes: drop mesh refs from empty nodes
        for n, m in zip(nodes, meshes):
            if not m["primitives"]:
                del n["mesh"]
        remap, keep = {}, []
        for i, m in enumerate(meshes):
            if m["primitives"]:
                remap[i] = len(keep)
                keep.append(m)
        for n in nodes:
            if "mesh" in n:
                n["mesh"] = remap[n["mesh"]]
        meshes = keep
    binary = b"".join(bin_chunks)
    gltf = {"asset": {"version": "2.0", "generator": "bhoomi_tree_blocks %s" % __version__}, "scene": default_scene, "scenes": gscenes,
            "nodes": nodes, "meshes": meshes, "materials": mat_list, "accessors": accessors, "bufferViews": buffer_views,
            "buffers": [{"byteLength": len(binary)}], "extras": extras}
    js = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    js += b" " * ((-len(js)) % 4)
    total = 12 + 8 + len(js) + 8 + len(binary)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<4sII", b"glTF", 2, total))
        fh.write(struct.pack("<I4s", len(js), b"JSON") + js)
        fh.write(struct.pack("<I4s", len(binary), b"BIN\x00") + binary)


# --- OBJ -----------------------------------------------------------------------------------------


def write_obj(path: str, scenes: List[Tuple[str, MeshBuilder, dict]], y_up: bool) -> None:
    lines = ["# Bhoomi tree blocks %s" % __version__, "mtllib bhoomi_tree_blocks.mtl"]
    base = 1
    for name, mb, _ in scenes:
        lines.append("o %s" % name)
        for hexcol, (verts, faces) in mb.groups.items():
            lines.append("usemtl bh_%s" % hexcol.lstrip("#"))
            for v in verts:
                x, y, z = to_y_up(v) if y_up else v
                lines.append("v %.4f %.4f %.4f" % (x, y, z))
            for a, b, c in faces:
                lines.append("f %d %d %d" % (a + base, b + base, c + base))
            base += len(verts)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def write_mtl(path: str, colours: Iterable[str]) -> None:
    out = []
    for c in sorted(set(colours)):
        r, g, b = hex_to_rgb(c)
        out += ["newmtl bh_%s" % c.lstrip("#"), "Kd %.4f %.4f %.4f" % (r, g, b), "Ka 0 0 0", "Ks 0.02 0.02 0.02", "d 1", ""]
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(out))


# =============================================================================
# 10. PIPELINE + CLI
# =============================================================================


@dataclass
class Config:
    csvs: List[str]
    out: str
    formats: List[str]
    seasons: List[str]
    ages: List[str]
    lod: str = "medium"
    seed: int = 1
    limit: int = 0
    only: List[str] = field(default_factory=list)
    jobs: int = 1
    y_up_obj: bool = True
    validate: bool = True
    expect: int = 0
    overrides: str = ""
    library_hash: str = ""


def process_species(args: Tuple[Species, Config, Dict[str, Dict[str, str]]]) -> dict:
    """Worker: build every age × season state of one species, write per-species
    files, and return manifest data + DXF block text."""
    sp, cfg, overrides = args
    need3d = any(f in cfg.formats for f in ("glb", "obj", "web")) or cfg.validate
    need2d = any(f in cfg.formats for f in ("svg", "dxf", "html", "web"))
    result = {"entries": [], "dxf": {"plan": [], "elevation": []}, "problems": [], "colours": set(), "signatures": []}
    for age in cfg.ages:
        model = build_model(sp, age, cfg.lod, cfg.seed, overrides)
        states = phenology(sp, model.cls)
        scenes, drawings, mesh_stats = [], {}, {}
        sig = hashlib.sha1()
        sig.update(("%s|%s|%s" % (model.cls.archetype, age, geometry_signature(model))).encode())
        for season in cfg.seasons:
            st = states[season]
            parts = season_parts(model, st)
            if need3d:
                mb = build_mesh(parts, st, cfg.lod)
                nv, nf = mb.stats()
                mesh_stats[season] = {"vertices": nv, "triangles": nf, "shells": mb.shells}
                if cfg.validate:
                    for prob in check_manifold(mb):
                        result["problems"].append("%s %s %s: %s" % (sp.id, age, season, prob))
                scenes.append(("%s_%s" % (sp.code, season), mb, {"season": season, "months": st.months, "density": st.density, "flowering": st.flower > 0}))
                result["colours"].update(mb.groups.keys())
            if need2d:
                for view in ("plan", "elevation"):
                    dw = build_drawing(model, parts, st, view)
                    drawings[(season, view)] = dw
                    if "dxf" in cfg.formats:
                        result["dxf"][view].append((block_name(sp, season, view, age), dxf_block(block_name(sp, season, view, age), dw), sp.index, SEASONS.index(season), age))
        stem = "%03d_%s%s" % (sp.index, sp.id, "" if age == "mature" else "_" + age)
        files = {}
        if "svg" in cfg.formats or "html" in cfg.formats:
            files["svg"] = "svg/%s.svg" % stem
            with open(os.path.join(cfg.out, files["svg"]), "w", encoding="utf-8") as fh:
                fh.write(svg_sheet(model, states, drawings, cfg.seasons))
        extras = {"species": sp.id, "scientific": sp.scientific, "archetype": model.cls.archetype, "age": age}
        if "glb" in cfg.formats and scenes:
            files["glb"] = "glb/%s.glb" % stem
            write_glb(os.path.join(cfg.out, files["glb"]), scenes, cfg.seasons.index("summer") if "summer" in cfg.seasons else 0, extras)
        if "obj" in cfg.formats and scenes:
            files["obj"] = "obj/%s.obj" % stem
            write_obj(os.path.join(cfg.out, files["obj"]), scenes, cfg.y_up_obj)
        if "web" in cfg.formats and scenes and age == "mature":
            files["web_glb"] = "glb/%s.glb" % web_name(sp)
            files["web_plan"] = "plan/%s.json" % web_name(sp)
            write_glb(os.path.join(cfg.out, "web", files["web_glb"]), scenes, cfg.seasons.index("summer") if "summer" in cfg.seasons else 0, extras)
            with open(os.path.join(cfg.out, "web", files["web_plan"]), "w", encoding="utf-8") as fh:
                json.dump({s_: web_items(drawings[(s_, "plan")]) for s_ in cfg.seasons}, fh, separators=(",", ":"))
        p = model.params
        result["signatures"].append(sig.hexdigest())
        result["entries"].append({
            "index": sp.index, "id": sp.id, "scientific": sp.scientific, "common": sp.common, "category": sp.category,
            "layer": sp.layer, "age": age, "seed": model.seed, "signature": sig.hexdigest()[:16],
            "archetype": model.cls.archetype, "archetype_label": model.arch.label, "branching": model.arch.branching,
            "envelope": model.arch.envelope, "foliage_topology": model.cls.foliage, "root_feature": model.cls.root,
            "stem_habit": model.cls.stem, "confidence": model.cls.confidence, "evidence": model.cls.evidence,
            "params": {"height": round(p.height, 3), "spread": round(p.spread, 3), "crown_base": round(p.crown_base, 3),
                       "fork_height": round(p.fork_z, 3), "dbh": round(p.dbh, 3), "lean_deg": round(math.degrees(p.lean), 2)},
            "phenology": states["summer"].habit,
            "seasons": {s: {"months": states[s].months, "foliage_density": states[s].density, "lobe_scale": states[s].lobe_scale,
                            "foliage_hex": states[s].foliage_hex, "flowering": round(states[s].flower, 2),
                            "flower_hex": states[s].flower_hex, "bare": states[s].bare, "note": states[s].note} for s in SEASONS},
            "mesh": mesh_stats,
            "dxf_blocks": {s: {v: block_name(sp, s, v, age) for v in ("plan", "elevation")} for s in cfg.seasons} if "dxf" in cfg.formats else {},
            "files": files, "setback_m": sp.min_setback, "parts": len(model.parts),
        })
    result["colours"] = sorted(result["colours"])
    return result


def web_name(sp: Species) -> str:
    """File-safe name for the web library, derived from the species id."""
    return re.sub(r"[^A-Za-z0-9_-]+", "-", sp.id).strip("-")[:80] or "sp%03d" % sp.index


def web_items(dw: Drawing) -> list:
    """Compact plan-symbol items for the Bhoomi viewport: layer, kind, flat points (cm precision)."""
    out = []
    for it in dw.items:
        if it.layer in ("BH_SETBACK", "BH_GROUND"):
            continue
        d = {"l": it.layer[3:].lower(), "k": "c" if it.kind == "circle" else "p"}
        if it.kind == "circle":
            d["x"], d["y"], d["r"] = round(it.pts[0][0], 2), round(it.pts[0][1], 2), round(max(it.radius, 0.01), 2)
        else:
            d["p"] = [round(v, 2) for q in it.pts for v in q]
            if it.closed:
                d["c"] = 1
            if it.widths:
                d["w"] = [round(max(w, 0.01), 3) for w in it.widths]
        if it.fill:
            d["f"] = it.fill
        out.append(d)
    return out


def write_web_index(cfg: "Config", entries: List[dict]) -> None:
    lib = {}
    for e in entries:
        if e["age"] != "mature" or "web_glb" not in e["files"]:
            continue
        lib[e["id"]] = {
            "i": e["index"], "sci": e["scientific"], "a": e["archetype"], "label": e["archetype_label"],
            "root": e["root_feature"], "h": e["params"]["height"], "s": e["params"]["spread"],
            "months": {k: v["months"] for k, v in e["seasons"].items()},
            "scenes": cfg.seasons, "glb": e["files"]["web_glb"], "plan": e["files"]["web_plan"],
        }
    index = {"generator": "bhoomi_tree_blocks", "version": __version__, "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
             "lod": cfg.lod, "seed": cfg.seed, "libraryHash": cfg.library_hash, "count": len(lib), "species": lib}
    tmp = os.path.join(cfg.out, "web", "index.json.tmp")
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(index, fh, separators=(",", ":"))
    os.replace(tmp, os.path.join(cfg.out, "web", "index.json"))


def default_csvs(here: str) -> List[str]:
    cands = [
        os.path.join(here, "input", "bhoomi-trees-MASTER-700.csv"),
        os.path.join(here, "..", "..", "..", "bhoomi-trees-MASTER-700.csv"),
        os.path.join(here, "..", "..", "docs", "species-template.csv"),
    ]
    out, seen = [], set()
    for c in cands:
        c = os.path.normpath(c)
        name = os.path.basename(c)
        if os.path.exists(c) and name not in seen:
            out.append(c)
            seen.add(name)
    return out


def load_overrides(path: str) -> Dict[str, Dict[str, str]]:
    if not path:
        return {}
    out = {}
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for row in csv.DictReader(fh):
            key = (row.get("ID") or row.get("id") or row.get("Scientific name") or "").strip()
            if key:
                out[key if row.get("ID") or row.get("id") else key.lower()] = {
                    "archetype": (row.get("Archetype") or row.get("archetype") or "").strip().upper(),
                    "root": (row.get("Root feature") or row.get("root") or "").strip().lower()}
    return out


def taxonomy_markdown(counts: Dict[str, int]) -> str:
    lines = ["# Bhoomi morphological taxonomy", "",
             "| Archetype | Branching archetype | Envelope | h_cb/H | Limb insertion (deg) | Gravitropism | Taper | DBH k | Foliage topology | Species |",
             "|---|---|---|---|---|---|---|---|---|---|"]
    for a in ARCHETYPES.values():
        lines.append("| %s | %s | %s | %.2f | %s | %+.2f | %.2f | %.2f | %s | %d |" % (
            a.label, a.branching, a.envelope, a.crown_base, "%g→%g" % a.limb_polar, a.gravitropism, a.taper, a.dbh_k,
            a.foliage, counts.get(a.key, 0)))
    lines += ["", "## Geometric rules", ""]
    lines += ["- **%s** — %s" % (a.label, a.rule) for a in ARCHETYPES.values()]
    lines += ["", "## Foliage topologies", ""]
    lines += ["- `%s` — %s" % kv for kv in FOLIAGE_TOPOLOGIES.items()]
    lines += ["", "## Root / base features", "", "`" + "`, `".join(ROOT_FEATURES) + "` — orthogonal to the crown archetype.", "",
              "## Allometry", "",
              "- DBH = k · 0.012 · H^1.3 · growth (slow 1.1, moderate 1.0, fast 0.9) · genus trunk factor",
              "- Age classes: sapling 0.22, young 0.5, mature 1.0 of mature size; H ∝ f^0.95, S ∝ f^1.1, crown base ×0.5/0.75/1",
              "- Trunk radius r(z) = r0 · max(floor, (1 − z/H)^taper) · (1 + 0.3 e^(−z/(0.5+3 r0)))  (root flare)",
              "- Child radius = 0.62 × parent radius at attachment (da Vinci area rule, Δ≈2.3); tips taper to 0.35",
              "- Child length = parent length × length_ratio × (1 − 0.3 t), clipped to the crown envelope",
              "- Lobe radius r = (3 · 1.6 V / (4π n))^(1/3)  (n lobes filling envelope volume V with 60% overlap)",
              ""]
    return "\n".join(lines)


def write_index_html(path: str, entries: List[dict]) -> None:
    cards = []
    for e in entries:
        if "svg" not in e["files"]:
            continue
        cards.append('<a class="card" data-arch="%s" data-text="%s" href="%s" target="_blank"><img loading="lazy" src="%s" alt=""><b>%03d %s</b><i>%s</i><span>%s · %s</span></a>' % (
            e["archetype"], _esc((e["scientific"] + " " + e["common"] + " " + e["id"]).lower()), e["files"]["svg"], e["files"]["svg"],
            e["index"], _esc(e["common"]), _esc(e["scientific"]), _esc(e["archetype_label"]), e["root_feature"]))
    opts = "".join('<option value="%s">%s</option>' % (a.key, _esc(a.label)) for a in ARCHETYPES.values())
    html = """<!doctype html><meta charset="utf-8"><title>Bhoomi tree blocks</title>
<style>body{font:13px -apple-system,Segoe UI,sans-serif;margin:0;background:#f4f4f0;color:#1c1f1c}
header{position:sticky;top:0;background:#fff;padding:12px 16px;display:flex;gap:12px;align-items:center;border-bottom:1px solid #ddd;z-index:2}
input,select{padding:6px 8px;border:1px solid #ccc;border-radius:8px}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:12px;padding:16px}
.card{background:#fff;border-radius:12px;padding:8px;text-decoration:none;color:inherit;box-shadow:0 1px 3px #0001;display:flex;flex-direction:column;gap:2px}
.card img{width:100%%;height:auto;border-radius:6px;background:#fbfbf8}.card i{color:#666}.card span{color:#2e6b4e;font-size:11.5px}</style>
<header><b>Bhoomi tree blocks</b><span id="n"></span><input id="q" placeholder="search species"><select id="a"><option value="">all archetypes</option>%s</select></header>
<main id="m">%s</main>
<script>const q=document.getElementById('q'),a=document.getElementById('a'),cs=[...document.querySelectorAll('.card')],n=document.getElementById('n');
function f(){let k=0;const t=q.value.toLowerCase();cs.forEach(c=>{const ok=(!t||c.dataset.text.includes(t))&&(!a.value||c.dataset.arch===a.value);c.style.display=ok?'':'none';k+=ok});n.textContent=k+' blocks'}
q.oninput=f;a.onchange=f;f()</script>""" % (opts, "\n".join(cards))
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(html)


def run(cfg: Config) -> int:
    t0 = time.time()
    species = load_species(cfg.csvs)
    if cfg.only:
        wanted = set(x.lower() for x in cfg.only)
        species = [s for s in species if s.id.lower() in wanted or str(s.index) in wanted or s.scientific.lower() in wanted or s.genus.lower() in wanted]
    if cfg.limit:
        species = species[: cfg.limit]
    for sub in ("svg", "glb", "obj", "dxf"):
        if sub in cfg.formats or (sub == "svg" and "html" in cfg.formats):
            os.makedirs(os.path.join(cfg.out, sub), exist_ok=True)
    os.makedirs(cfg.out, exist_ok=True)
    if "web" in cfg.formats:
        for sub in ("glb", "plan"):
            os.makedirs(os.path.join(cfg.out, "web", sub), exist_ok=True)
    overrides = load_overrides(cfg.overrides)
    print("Bhoomi tree blocks %s | %d species x %d age(s) x %d season(s) | LOD %s | formats %s" % (
        __version__, len(species), len(cfg.ages), len(cfg.seasons), cfg.lod, ",".join(cfg.formats)))
    tasks = [(s, cfg, overrides) for s in species]
    results = []
    if cfg.jobs > 1 and len(tasks) > 1:
        from concurrent.futures import ProcessPoolExecutor
        with ProcessPoolExecutor(max_workers=cfg.jobs) as ex:
            for i, r in enumerate(ex.map(process_species, tasks, chunksize=4)):
                results.append(r)
                if (i + 1) % 100 == 0:
                    print("  %d/%d species" % (i + 1, len(tasks)))
    else:
        for i, t in enumerate(tasks):
            results.append(process_species(t))
            if (i + 1) % 100 == 0:
                print("  %d/%d species" % (i + 1, len(tasks)))

    entries = [e for r in results for e in r["entries"]]
    problems = [p for r in results for p in r["problems"]]
    sigs = [s for r in results for s in r["signatures"]]
    ref_age = "mature" if "mature" in cfg.ages else cfg.ages[-1]
    counts: Dict[str, int] = {}
    for e in entries:
        if e["age"] == ref_age:
            counts[e["archetype"]] = counts.get(e["archetype"], 0) + 1

    if "dxf" in cfg.formats:
        for view, cell_w, cell_h in (("plan", 36.0, 36.0), ("elevation", 36.0, 56.0)):
            blocks = sorted((b for r in results for b in r["dxf"][view]), key=lambda b: (b[2], cfg.ages.index(b[4]), b[3]))
            layout, labels = [], []
            row = 0
            last = None
            for name, _, idx, si, age in blocks:
                if (idx, age) != last:
                    row += 1
                    last = (idx, age)
                    sp = next(s for s in species if s.index == idx)
                    labels.append(("%03d %s%s" % (idx, sp.scientific, "" if age == "mature" else " (%s)" % age), -cell_w * 1.2, -row * cell_h + 1.0, 1.2))
                layout.append((name, si * cell_w, -row * cell_h + (0 if view == "plan" else -cell_h / 2 + 4)))
            write_dxf(os.path.join(cfg.out, "dxf", "bhoomi_tree_blocks_%s.dxf" % view), [(b[0], b[1]) for b in blocks], layout, labels)
    if "obj" in cfg.formats:
        write_mtl(os.path.join(cfg.out, "obj", "bhoomi_tree_blocks.mtl"), [c for r in results for c in r["colours"]])
    if "html" in cfg.formats:
        write_index_html(os.path.join(cfg.out, "index.html"), entries)
    if "web" in cfg.formats:
        write_web_index(cfg, entries)
    manifest = {"generator": "bhoomi_tree_blocks", "version": __version__, "seed": cfg.seed, "lod": cfg.lod,
                "coordinate_system": {"units": "m", "internal_up": "Z", "glb_up": "Y", "obj_up": "Y" if cfg.y_up_obj else "Z"},
                "seasons": cfg.seasons, "ages": cfg.ages, "variant_count": len(entries), "species_count": len(species),
                "archetype_counts": counts, "variants": entries}
    with open(os.path.join(cfg.out, "manifest.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=1)
    with open(os.path.join(cfg.out, "classification.csv"), "w", encoding="utf-8", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["Index", "ID", "Scientific name", "Category", "Layer", "Height (m)", "Spread (m)", "Archetype", "Root feature", "Stem habit", "Foliage topology", "Confidence", "Evidence"])
        for e in entries:
            if e["age"] == ref_age:
                w.writerow([e["index"], e["id"], e["scientific"], e["category"], e["layer"], e["params"]["height"], e["params"]["spread"],
                            e["archetype"], e["root_feature"], e["stem_habit"], e["foliage_topology"], e["confidence"], "; ".join(e["evidence"])])
    with open(os.path.join(cfg.out, "taxonomy.md"), "w", encoding="utf-8") as fh:
        fh.write(taxonomy_markdown(counts))

    unique = len(set(sigs))
    tris = sum(s["triangles"] for e in entries for s in e["mesh"].values())
    print("\nVariants: %d (unique signatures %d) | species %d | %.1f s" % (len(entries), unique, len(species), time.time() - t0))
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print("  %-22s %4d" % (k, v))
    if tris:
        print("Triangles: %d total, %.0f per seasonal state" % (tris, tris / max(1, len(entries) * len(cfg.seasons))))
    if cfg.validate:
        print("Manifold check: %s" % ("PASS - every shell closed and consistently oriented" if not problems else "%d problems" % len(problems)))
        for p in problems[:20]:
            print("  " + p)
    ok = not problems and unique == len(entries)
    if cfg.expect and len(species) != cfg.expect:
        print("NOTE: expected %d species, found %d (check the input CSVs)" % (cfg.expect, len(species)))
    print("Output: %s" % os.path.abspath(cfg.out))
    return 0 if ok else 1


def main(argv: Optional[Sequence[str]] = None) -> int:
    here = os.path.dirname(os.path.abspath(__file__))
    try:  # Windows consoles default to cp1252
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[attr-defined]
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="Generate Bhoomi parametric tree blocks (2D plan/elevation + 3D, 4 seasons).")
    ap.add_argument("--csv", action="append", help="species CSV (repeatable). Default: the 700-row master + Bhoomi's 48-species library")
    ap.add_argument("--out", default=os.path.join(here, "out"))
    ap.add_argument("--formats", default="json,svg,dxf,glb,html", help="comma list of json,svg,dxf,glb,obj,html,web (web = Bhoomi viewport library)")
    ap.add_argument("--represent", choices=["2d", "3d", "both"], default="both", help="shortcut: 2d drops glb/obj, 3d drops svg/dxf/html")
    ap.add_argument("--seasons", default=",".join(SEASONS))
    ap.add_argument("--ages", default="mature", help="comma list of sapling,young,mature or 'all'")
    ap.add_argument("--lod", choices=list(LOD_SETTINGS), default="medium")
    ap.add_argument("--seed", type=int, default=1, help="global seed; the same seed always reproduces the same blocks")
    ap.add_argument("--limit", type=int, default=0, help="only the first N species (alphabetical)")
    ap.add_argument("--only", default="", help="comma list of species ids, indices, scientific names or genera")
    ap.add_argument("--jobs", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    ap.add_argument("--obj-z-up", action="store_true", help="write OBJ Z-up (Rhino) instead of Y-up")
    ap.add_argument("--no-validate", action="store_true")
    ap.add_argument("--overrides", default="", help="CSV with ID, Archetype, Root feature to correct classifications")
    ap.add_argument("--library-hash", default="", help="hash of the source library, stored in web/index.json (used by the Bhoomi server)")
    ap.add_argument("--taxonomy", action="store_true", help="print the taxonomy table and exit")
    a = ap.parse_args(argv)
    if a.taxonomy:
        print(taxonomy_markdown({}))
        return 0
    formats = [f.strip().lower() for f in a.formats.split(",") if f.strip()]
    if a.represent == "2d":
        formats = [f for f in formats if f not in ("glb", "obj")]
    elif a.represent == "3d":
        formats = [f for f in formats if f not in ("svg", "dxf", "html", "web")]
    seasons = [s.strip().lower() for s in a.seasons.split(",") if s.strip()]
    ages = list(AGE_CLASSES) if a.ages == "all" else [x.strip() for x in a.ages.split(",") if x.strip()]
    for s in seasons:
        if s not in SEASONS:
            ap.error("unknown season %r" % s)
    for x in ages:
        if x not in AGE_CLASSES:
            ap.error("unknown age %r" % x)
    csvs = a.csv or default_csvs(here)
    if not csvs:
        ap.error("no species CSV found; pass --csv")
    cfg = Config(csvs=csvs, out=a.out, formats=formats, seasons=seasons, ages=ages, lod=a.lod, seed=a.seed, limit=a.limit,
                 only=[x.strip() for x in a.only.split(",") if x.strip()], jobs=a.jobs, y_up_obj=not a.obj_z_up,
                 validate=not a.no_validate, expect=EXPECTED_VARIANTS if not a.csv and not a.only and not a.limit else 0,
                 overrides=a.overrides, library_hash=a.library_hash)
    return run(cfg)


# =============================================================================
# 11. RHINO ADAPTER (optional) — run inside Rhino 8's Python 3 script editor
# =============================================================================


def rhino_create_blocks(only: Sequence[str] = (), seasons: Sequence[str] = ("summer", "winter"), views: Sequence[str] = ("3d", "plan", "elevation"),
                        lod: str = "low", csvs: Optional[Sequence[str]] = None, seed: int = 1, spacing: float = 40.0) -> List[str]:
    """Create Rhino block definitions (and one row of instances per species) directly
    with RhinoCommon. Example, in Rhino 8 ScriptEditor (Python 3):

        import sys; sys.path.append(r"...\\bhoomi\\tools\\tree_blocks")
        import bhoomi_tree_blocks as bt
        bt.rhino_create_blocks(only=["Azadirachta indica", "Ficus benghalensis"])
    """
    import Rhino  # type: ignore
    import scriptcontext as sc  # type: ignore
    import System  # type: ignore

    here = os.path.dirname(os.path.abspath(__file__))
    species = load_species(list(csvs) if csvs else default_csvs(here))
    if only:
        wanted = set(x.lower() for x in only)
        species = [s for s in species if s.id.lower() in wanted or s.scientific.lower() in wanted or s.genus.lower() in wanted or str(s.index) in wanted]
    doc = sc.doc
    created = []
    for row, sp in enumerate(species):
        model = build_model(sp, "mature", lod, seed)
        states = phenology(sp, model.cls)
        col = 0
        for season in seasons:
            st = states[season]
            parts = season_parts(model, st)
            for view in views:
                geoms, attrs = [], []
                if view == "3d":
                    mb = build_mesh(parts, st, lod)
                    for hexcol, (verts, faces) in mb.groups.items():
                        m = Rhino.Geometry.Mesh()
                        for v in verts:
                            m.Vertices.Add(v[0], v[1], v[2])
                        for f in faces:
                            m.Faces.AddFace(f[0], f[1], f[2])
                        m.Normals.ComputeNormals()
                        m.Compact()
                        at = Rhino.DocObjects.ObjectAttributes()
                        r, g, b = [int(x * 255) for x in hex_to_rgb(hexcol)]
                        at.ObjectColor = System.Drawing.Color.FromArgb(r, g, b)
                        at.ColorSource = Rhino.DocObjects.ObjectColorSource.ColorFromObject
                        geoms.append(m)
                        attrs.append(at)
                else:
                    dw = build_drawing(model, parts, st, view)
                    for it in dw.items:
                        at = Rhino.DocObjects.ObjectAttributes()
                        idx = doc.Layers.FindByFullPath(it.layer, -1)
                        if idx < 0:
                            layer = Rhino.DocObjects.Layer()
                            layer.Name = it.layer
                            idx = doc.Layers.Add(layer)
                        at.LayerIndex = idx
                        if it.kind == "circle":
                            geoms.append(Rhino.Geometry.ArcCurve(Rhino.Geometry.Circle(Rhino.Geometry.Point3d(it.pts[0][0], it.pts[0][1], 0), max(it.radius, 0.005))))
                        else:
                            pl = Rhino.Geometry.Polyline([Rhino.Geometry.Point3d(x, y, 0) for x, y in it.pts] + ([Rhino.Geometry.Point3d(it.pts[0][0], it.pts[0][1], 0)] if it.closed else []))
                            geoms.append(pl.ToNurbsCurve())
                        attrs.append(at)
                name = block_name(sp, season, "plan" if view == "plan" else "elevation", "mature") if view != "3d" else "BH%03d_%s_%s_3D" % (sp.index, sp.code, season.upper())
                existing = doc.InstanceDefinitions.Find(name)
                if existing is not None:
                    doc.InstanceDefinitions.Delete(existing.Index, True, True)
                idef = doc.InstanceDefinitions.Add(name, sp.scientific + " · " + season, Rhino.Geometry.Point3d.Origin, geoms, attrs)
                if idef >= 0:
                    xf = Rhino.Geometry.Transform.Translation(col * spacing, -row * spacing, 0)
                    doc.Objects.AddInstanceObject(idef, xf)
                    created.append(name)
                col += 1
    doc.Views.Redraw()
    return created


if __name__ == "__main__":
    sys.exit(main())
