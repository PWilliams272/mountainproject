"""Build an offline "crag pack": one folder holding an area's data, photos and a map viewer.

The pack opens from ``index.html`` with no server and no network. Photos are classified by
filename (``_topo`` marks route-line overlays); a real image classifier is a later step.
"""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Any

import pandas as pd
import requests

from ..reader.hierarchy import resolve_area
from ..reader.loaders import load_exports
from .grades import parse_grade

ASSETS = Path(__file__).parent / "assets"
USER_AGENT = "mountainproject-personal-research/0.1 (building a personal offline pack)"


def _clean(value: Any) -> Any:
    """Make a pandas/numpy value JSON-safe (NaN/NaT to None, timestamps to dates, numpy to python)."""
    if value is None or value is pd.NaT:
        return None
    if isinstance(value, pd.Timestamp):
        return value.date().isoformat()
    if hasattr(value, "item") and not isinstance(value, (list, dict, str)):
        value = value.item()
    if isinstance(value, float) and pd.isna(value):
        return None
    return value


def _id_from_url(url: str) -> str:
    parts = url.rstrip("/").split("/")
    return parts[-2] if len(parts) >= 2 and parts[-2].isdigit() else ""


def photo_kind(thumbnail_url: str | None) -> str:
    """``topo`` for route-line overlay photos (filename ``..._topo.jpg``), else ``photo``."""
    return "topo" if "_topo" in (thumbnail_url or "") else "photo"


def sized_url(thumbnail_url: str, size: str) -> str:
    base = thumbnail_url.split("?", 1)[0]
    return base.replace("_smallMed_", f"_{size}_", 1)


def collect_pack_data(area_identifier: str) -> dict[str, Any]:
    """Gather an area subtree from the best copy of each record (see ``load_exports(dedupe=True)``)."""
    loaded = load_exports(
        select_all=True,
        open_duckdb=False,
        tables=("areas", "routes", "comments", "photos", "route_stats_summary"),
        dedupe=True,
    )
    root = resolve_area(loaded, area_identifier)
    root_url = root["url"]
    areas = loaded.areas[loaded.areas["breadcrumb_urls"].apply(lambda v: root_url in list(v))
                         | (loaded.areas["url"] == root_url)]
    routes = loaded.routes[loaded.routes["breadcrumb_urls"].apply(lambda v: root_url in list(v))]
    stats = loaded.route_stats_summary
    stats = stats.drop_duplicates("route_id").set_index("route_id") if not stats.empty else stats

    area_rows = [
        {
            "id": str(r["area_id"]),
            "n": r["name"],
            "parent": _id_from_url(r["breadcrumb_urls"][-1]) if len(r["breadcrumb_urls"]) else "",
            "lat": _clean(r["latitude"]),
            "lon": _clean(r["longitude"]),
            "desc": _clean(r["description"]),
            "access": _clean(r["getting_there"]),
            "url": r["url"],
        }
        for _, r in areas.iterrows()
    ]
    route_rows = []
    for _, r in routes.iterrows():
        label, system, key = parse_grade(r["yds_grade"])
        tick = stats.loc[r["route_id"]] if len(stats) and r["route_id"] in stats.index else None
        route_rows.append(
            {
                "id": str(r["route_id"]),
                "n": r["name"],
                "area": _id_from_url(r["breadcrumb_urls"][-1]),
                "g": label,
                "gs": system,
                "gk": key,
                "types": [t for t in r["type_tags"] if t != "Alpine"] or list(r["type_tags"]),
                "ft": _clean(r["length_ft"]),
                "m": _clean(r["length_m"]),
                "pitches": _clean(r["pitches"]),
                "lat": _clean(r["latitude"]),
                "lon": _clean(r["longitude"]),
                "stars": _clean(r["stars_avg"]),
                "votes": _clean(r["vote_count"]),
                "fa": _clean(r["fa"]),
                "desc": _clean(r["description"]),
                "prot": _clean(r["protection"]),
                "loc": _clean(r["location"]),
                "ticks": int(tick["ticks_count"]) if tick is not None else None,
                "todos": int(tick["todos_count"]) if tick is not None else None,
                "url": r["url"],
            }
        )
    parent_ids = {a["id"] for a in area_rows} | {r["id"] for r in route_rows}
    photos = loaded.photos[loaded.photos["parent_id"].astype(str).isin(parent_ids)]
    photos = photos.drop_duplicates(["parent_type", "parent_id", "photo_id"])
    photo_rows = [
        {
            "id": str(p["photo_id"]),
            "pt": p["parent_type"],
            "pid": str(p["parent_id"]),
            "title": _clean(p["title"]),
            "kind": photo_kind(p["thumbnail_url"]),
            "src": p["thumbnail_url"],
        }
        for _, p in photos.iterrows()
        if p["thumbnail_url"]
    ]
    comments = loaded.comments[loaded.comments["parent_id"].astype(str).isin(parent_ids)]
    comment_rows = [
        {
            "pt": c["parent_type"],
            "pid": str(c["parent_id"]),
            "by": _clean(c["author_name"]),
            "at": _clean(c["posted_at"]),
            "body": _clean(c["body"]),
        }
        for _, c in comments.drop_duplicates("comment_id").iterrows()
    ]
    return {
        "root": {"id": str(root["area_id"]), "name": root["name"], "url": root_url},
        "areas": area_rows,
        "routes": route_rows,
        "photos": photo_rows,
        "comments": comment_rows,
    }


def download_photos(
    data: dict[str, Any],
    out_dir: Path,
    *,
    delay: float = 0.2,
    medium_for: tuple[str, ...] = ("topo",),
) -> dict[str, int]:
    """Download one thumbnail per distinct photo, plus medium size for the kinds in ``medium_for``."""
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    stats = {"thumb": 0, "medium": 0, "failed": 0, "cached": 0}
    seen: set[str] = set()
    for photo in data["photos"]:
        if photo["id"] in seen:
            continue
        seen.add(photo["id"])
        wanted = [("thumb", photo["src"].split("?", 1)[0])]
        if photo["kind"] in medium_for:
            wanted.append(("medium", sized_url(photo["src"], "medium")))
        for size, url in wanted:
            dest = out_dir / "photos" / size / f"{photo['id']}.jpg"
            if dest.exists():
                stats["cached"] += 1
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                time.sleep(delay)
                response = session.get(url, timeout=30)
                if response.status_code == 200 and response.headers.get("content-type", "").startswith("image/"):
                    dest.write_bytes(response.content)
                    stats[size] += 1
                else:
                    stats["failed"] += 1
            except requests.RequestException:
                stats["failed"] += 1
    return stats


def write_pack(data: dict[str, Any], out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for item in ASSETS.iterdir():
        target = out_dir / item.name
        if item.is_dir():
            shutil.copytree(item, target, dirs_exist_ok=True)
        else:
            shutil.copy2(item, target)
    have = {
        size: {p.stem for p in (out_dir / "photos" / size).glob("*.jpg")} for size in ("thumb", "medium")
    }
    for photo in data["photos"]:
        photo["thumb"] = photo["id"] in have["thumb"]
        photo["medium"] = photo["id"] in have["medium"]
        photo.pop("src", None)
    (out_dir / "data.js").write_text(
        "window.PACK = " + json.dumps(data, separators=(",", ":"), allow_nan=False) + ";\n",
        encoding="utf-8",
    )


def build_pack(area_identifier: str, out_dir: Path, *, download: bool = True, delay: float = 0.2) -> dict[str, Any]:
    data = collect_pack_data(area_identifier)
    stats = download_photos(data, out_dir, delay=delay) if download else {}
    write_pack(data, out_dir)
    return {"root": data["root"]["name"], "areas": len(data["areas"]), "routes": len(data["routes"]),
            "photos": len(data["photos"]), "topos": sum(p["kind"] == "topo" for p in data["photos"]),
            "comments": len(data["comments"]), "download": stats}
