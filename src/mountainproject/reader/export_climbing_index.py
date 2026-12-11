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

from .loaders import (
    TABLE_FILES,
    export_ranks,
    load_manifests,
    prefer_best_export,
    read_jsonl_many,
    resolve_project_root,
    select_output_dirs,
)

# Continent roots are the lowest-priority exports; see storage.catalog.export_priority_key.

DEFAULT_OUTPUT_DIR = "climbing_index"


def _load_all_areas(project_root: Path | None = None) -> pd.DataFrame:
    output_dirs = select_output_dirs(select_all=True, project_root=project_root)
    areas = read_jsonl_many(output_dirs, TABLE_FILES["areas"])
    if areas.empty:
        raise RuntimeError("No areas.jsonl rows found across any export — check data/exports/.")
    areas.attrs["export_ranks"] = export_ranks(load_manifests(output_dirs))
    return areas


def _dedup_areas(areas: pd.DataFrame) -> pd.DataFrame:
    # One row per area_id, taken from its highest-priority export: a refresh-area export (newest
    # first) beats an original pull; among original pulls a state/sub-region export beats a
    # continent root. See storage.catalog.export_priority_key.
    ranks = areas.attrs.get("export_ranks") or {name: 0 for name in areas["output_name"].unique()}
    return prefer_best_export(areas, ["area_id"], ranks).drop_duplicates(subset="area_id")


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
