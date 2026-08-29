"""Export a compact, deduped, hierarchy-aware area index for external map consumers.

Produces one small JSON file per top-level region (state / named sub-region / continent)
plus a manifest listing each region's bounding box, so a consumer (e.g. weather-map's
Leaflet frontend) can lazily fetch only the region files that intersect the current map
viewport instead of shipping all ~80k areas up front.

Run directly: `python -m mountainproject.reader.export_climbing_index [output_dir]`
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

from .loaders import TABLE_FILES, read_jsonl_many, resolve_project_root, select_output_dirs

# The 8 international continent-root exports. An area also covered by a state or named
# sub-region export should prefer that more specific export's row when deduping, since
# the continent root is a superset that duplicates every reachable state/sub-region.
CONTINENT_ROOTS = {
    "africa",
    "antarctica",
    "asia",
    "australia",
    "europe",
    "north_america",
    "oceania",
    "south_america",
}

DEFAULT_OUTPUT_DIR = "climbing_index"


def _load_all_areas(project_root: Path | None = None) -> pd.DataFrame:
    output_dirs = select_output_dirs(select_all=True, project_root=project_root)
    areas = read_jsonl_many(output_dirs, TABLE_FILES["areas"])
    if areas.empty:
        raise RuntimeError("No areas.jsonl rows found across any export — check data/exports/.")
    return areas


def _dedup_areas(areas: pd.DataFrame) -> pd.DataFrame:
    # Prefer non-continent-root exports: sort so continent-root rows sort last, then
    # keep the first row per area_id. Ties among non-continent-root exports are broken
    # arbitrarily (row content doesn't meaningfully differ between exports for a given
    # area — output_name is provenance, not content).
    areas = areas.copy()
    areas["_is_continent_root"] = areas["output_name"].isin(CONTINENT_ROOTS)
    areas = areas.sort_values("_is_continent_root", kind="stable")
    areas = areas.drop_duplicates(subset="area_id", keep="first")
    return areas.drop(columns="_is_continent_root")


def _region_for(breadcrumbs: object) -> str | None:
    # breadcrumbs[0] is always "All Locations" per the data-format doc; breadcrumbs[1]
    # (state / country / named sub-region) is the natural top-level grouping key.
    if not isinstance(breadcrumbs, list) or len(breadcrumbs) < 2:
        return None
    return str(breadcrumbs[1])


def _region_slug(region_name: str) -> str:
    return region_name.strip().lower().replace(" ", "_").replace("/", "-")


def build_index(output_dir: Path, project_root: Path | None = None) -> None:
    areas = _load_all_areas(project_root)
    before = len(areas)
    areas = _dedup_areas(areas)
    print(f"Loaded {before} area rows across all exports, {len(areas)} distinct area_id after dedup.")

    areas = areas[areas["latitude"].notna() & areas["longitude"].notna()].copy()
    print(f"{len(areas)} areas have lat/lon and will be exported.")

    areas["depth"] = areas["breadcrumbs"].apply(
        lambda b: len(b) if isinstance(b, list) else None
    )
    areas["region"] = areas["breadcrumbs"].apply(_region_for)
    areas = areas[areas["region"].notna()]

    output_dir.mkdir(parents=True, exist_ok=True)
    manifest: dict[str, dict] = {}

    for region_name, group in areas.groupby("region"):
        slug = _region_slug(region_name)
        records = [
            {
                "id": row.area_id,
                "n": row.name,
                "lat": round(float(row.latitude), 5),
                "lon": round(float(row.longitude), 5),
                "d": int(row.depth),
                "rc": int(row.route_count) if pd.notna(row.route_count) else 0,
                "u": row.url,
            }
            for row in group.itertuples()
        ]
        out_path = output_dir / f"{slug}.json"
        out_path.write_text(json.dumps(records, separators=(",", ":")))
        manifest[slug] = {
            "name": region_name,
            "count": len(records),
            "bbox": [
                round(float(group["longitude"].min()), 5),
                round(float(group["latitude"].min()), 5),
                round(float(group["longitude"].max()), 5),
                round(float(group["latitude"].max()), 5),
            ],
        }
        print(f"  {slug}: {len(records)} areas, {out_path.stat().st_size / 1024:.1f} KB")

    (output_dir / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
    total_bytes = sum((output_dir / f"{s}.json").stat().st_size for s in manifest)
    print(f"\n{len(manifest)} region files, {total_bytes / 1024 / 1024:.1f} MB total, "
          f"manifest.json {((output_dir / 'manifest.json').stat().st_size) / 1024:.1f} KB")


def main() -> None:
    output_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else resolve_project_root() / DEFAULT_OUTPUT_DIR
    build_index(output_dir)


if __name__ == "__main__":
    main()
