"""Build an offline "crag pack": one folder holding an area's data, photos and a map viewer.

The pack opens from ``index.html`` with no server and no network. Photos are classified by
filename (``_topo`` marks route-line overlays); a real image classifier is a later step.
"""

from __future__ import annotations

import json
import math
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


def mark_coordinate_outliers(areas: list[dict[str, Any]], routes: list[dict[str, Any]], max_km: float = 40.0) -> int:
    """Blank coordinates more than ``max_km`` from the median route (bad data plots routes across the country).

    The records stay in the pack and its lists; they just have no map position.
    """
    points = [(r["lat"], r["lon"]) for r in routes if r["lat"] is not None and r["lon"] is not None]
    if not points:
        return 0
    mid_lat = sorted(p[0] for p in points)[len(points) // 2]
    mid_lon = sorted(p[1] for p in points)[len(points) // 2]
    scale = math.cos(math.radians(mid_lat))
    blanked = 0
    for row in [*areas, *routes]:
        if row["lat"] is None or row["lon"] is None:
            continue
        if math.hypot((row["lat"] - mid_lat) * 111.0, (row["lon"] - mid_lon) * 111.0 * scale) > max_km:
            row["lat"] = row["lon"] = None
            blanked += 1
    return blanked


def assign_order(area_rows: list[dict[str, Any]], route_rows: list[dict[str, Any]], areas: pd.DataFrame) -> None:
    """Add ``ord`` (position on the parent's Mountain Project page) to routes and child areas.

    Mountain Project lists an area's climbs in its own order, normally left to right along the wall;
    the page order is what the scrape saved in ``route_urls`` / ``child_area_urls``.
    """
    route_pos: dict[str, int] = {}
    area_pos: dict[str, int] = {}
    for _, a in areas.iterrows():
        for i, url in enumerate(list(a["route_urls"])):
            route_pos.setdefault(url, i)
        for i, url in enumerate(list(a["child_area_urls"])):
            area_pos.setdefault(url, i)
    for rows, pos in ((route_rows, route_pos), (area_rows, area_pos)):
        groups: dict[str, list[dict[str, Any]]] = {}
        parent_key = "area" if rows is route_rows else "parent"
        for row in rows:
            groups.setdefault(row[parent_key], []).append(row)
        for members in groups.values():
            members.sort(key=lambda r: (pos.get(r["url"], 10**6), r["n"]))
            for i, row in enumerate(members):
                row["ord"] = i


def collect_pack_data(area_identifiers: list[str], name: str | None = None) -> dict[str, Any]:
    """Gather an area subtree from the best copy of each record (see ``load_exports(dedupe=True)``)."""
    loaded = load_exports(
        select_all=True,
        open_duckdb=False,
        tables=("areas", "routes", "comments", "photos", "route_stats_summary"),
        dedupe=True,
    )
    roots = [resolve_area(loaded, identifier) for identifier in area_identifiers]
    root_urls = {root["url"] for root in roots}
    areas = loaded.areas[
        loaded.areas["breadcrumb_urls"].apply(lambda v: bool(root_urls & set(v))) | loaded.areas["url"].isin(root_urls)
    ]
    routes = loaded.routes[loaded.routes["breadcrumb_urls"].apply(lambda v: bool(root_urls & set(v)))]
    single = len(roots) == 1
    root_id = str(roots[0]["area_id"]) if single else "pack-root"
    root_name = name or (roots[0]["name"] if single else " + ".join(r["name"] for r in roots))
    stats = loaded.route_stats_summary
    stats = stats.drop_duplicates("route_id").set_index("route_id") if not stats.empty else stats

    area_rows = [
        {
            "id": str(r["area_id"]),
            "n": r["name"],
            "parent": root_id if r["url"] in root_urls and not single
            else (_id_from_url(r["breadcrumb_urls"][-1]) if len(r["breadcrumb_urls"]) else ""),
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
    assign_order(area_rows, route_rows, areas)
    if not single:
        area_rows.append({"id": root_id, "n": root_name, "parent": "", "lat": None, "lon": None,
                          "desc": None, "access": None, "url": ""})
    mark_coordinate_outliers(area_rows, route_rows)
    parent_ids = {a["id"] for a in area_rows} | {r["id"] for r in route_rows}
    photos = loaded.photos[loaded.photos["parent_id"].astype(str).isin(parent_ids)]
    photos = photos.drop_duplicates(["parent_type", "parent_id", "photo_id"])
    photo_rows = [
        {
            "id": str(p["photo_id"]),
            "pt": p["parent_type"],
            "pid": str(p["parent_id"]),
            "title": _clean(p["title"]),
            "kind": photo_kind(_clean(p["thumbnail_url"])),
            "src": _clean(p["thumbnail_url"]),
        }
        for _, p in photos.iterrows()
        if _clean(p["thumbnail_url"])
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
        "root": {"id": root_id, "name": root_name, "url": roots[0]["url"] if single else ""},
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


NAIP_EXPORT = (
    "https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage"
    "?bbox={x0},{y0},{x1},{y1}&bboxSR=3857&imageSR=3857&size=256,256&format=jpg"
    "&interpolation=RSP_BilinearInterpolation&f=image"
)
_MERC = 20037508.342789244


def _naip_url(z: int, x: int, y: int, span: int = 1) -> str:
    """exportImage URL for the ``span`` x ``span`` block of tiles whose top-left tile is (x, y)."""
    width = 2 * _MERC / 2**z
    url = NAIP_EXPORT.format(
        x0=-_MERC + x * width, y0=_MERC - (y + span) * width, x1=-_MERC + (x + span) * width, y1=_MERC - y * width
    )
    return url.replace("size=256,256", f"size={256 * span},{256 * span}")


NAIP_BLOCK = 4  # the image service renders slowly per request, so fetch 4x4 tile blocks and slice them


def _cached_url(service: str):
    template = f"https://basemap.nationalmap.gov/arcgis/rest/services/{service}/MapServer/tile/{{z}}/{{y}}/{{x}}"
    return lambda z, x, y: template.format(z=z, x=x, y=y)


# name -> (url builder, zoom range, tile radius around each route/area point). All USGS The National Map
# (public-domain data). The cached services stop at zoom 16, so "naip" renders sharper imagery (about
# 0.3-0.6 m per pixel) straight from the NAIP image service for zoom 17-18.
TILE_SOURCES = {
    "topo": (_cached_url("USGSTopo"), range(10, 17), 2),
    "imagery": (_cached_url("USGSImageryOnly"), range(10, 17), 2),
    "naip": (_naip_url, range(17, 19), 1),
    # Elevation for the 3D view: Terrarium-encoded PNGs from the open "Terrain Tiles" dataset (AWS Open Data;
    # built from USGS 3DEP and other public sources). Data only: it is never drawn as a map layer.
    "dem": (
        lambda z, x, y: f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
        range(8, 15),
        2,
    ),
}
TILE_EXT = {"dem": "png"}
MAX_NATIVE_ZOOM = 16
NAIP_MAX_ZOOM = 18


def tile_xy(lat: float, lon: float, zoom: int) -> tuple[int, int]:
    n = 2**zoom
    x = int((lon + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n)
    return x, y


def tiles_needed(data: dict[str, Any], zooms: range, radius: int = 2) -> list[tuple[int, int, int]]:
    """Tiles within ``radius`` tiles of any route or area point, at each zoom (not the full bounding box)."""
    points = {
        (round(r["lat"], 5), round(r["lon"], 5))
        for r in data["routes"] + data["areas"]
        if r.get("lat") is not None and r.get("lon") is not None
    }
    needed: set[tuple[int, int, int]] = set()
    for z in zooms:
        limit = 2**z
        for lat, lon in points:
            x, y = tile_xy(lat, lon, z)
            for dx in range(-radius, radius + 1):
                for dy in range(-radius, radius + 1):
                    if 0 <= x + dx < limit and 0 <= y + dy < limit:
                        needed.add((z, x + dx, y + dy))
    return sorted(needed)


def _download_naip_blocks(session: requests.Session, todo: list, counts: dict[str, int], delay: float) -> None:
    import io

    from PIL import Image

    blocks: dict[tuple[int, int, int], list] = {}
    for z, x, y, dest in todo:
        blocks.setdefault((z, x // NAIP_BLOCK * NAIP_BLOCK, y // NAIP_BLOCK * NAIP_BLOCK), []).append((x, y, dest))
    for (z, x0, y0), members in sorted(blocks.items()):
        try:
            time.sleep(delay)
            response = session.get(_naip_url(z, x0, y0, NAIP_BLOCK), timeout=120)
            if response.status_code != 200 or not response.headers.get("content-type", "").startswith("image/"):
                counts["missing"] += len(members)
                continue
            mosaic = Image.open(io.BytesIO(response.content)).convert("RGB")
        except (requests.RequestException, OSError):
            counts["missing"] += len(members)
            continue
        for x, y, dest in members:
            left, top = (x - x0) * 256, (y - y0) * 256
            dest.parent.mkdir(parents=True, exist_ok=True)
            mosaic.crop((left, top, left + 256, top + 256)).save(dest, "JPEG", quality=82)
            counts["saved"] += 1


def download_tiles(
    data: dict[str, Any],
    out_dir: Path,
    *,
    sources: tuple[str, ...] = tuple(TILE_SOURCES),
    delay: float = 0.1,
    max_tiles: int = 12000,
) -> dict[str, Any]:
    """Save map tiles around the pack's routes so the map works with no signal."""
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    stats: dict[str, Any] = {}
    for name in sources:
        url_for, zooms, radius = TILE_SOURCES[name]
        needed = tiles_needed(data, zooms, radius)
        if len(needed) > max_tiles:
            raise ValueError(f"{name}: {len(needed)} tiles exceeds the limit of {max_tiles}.")
        counts = {"tiles": len(needed), "saved": 0, "cached": 0, "missing": 0}
        todo = []
        for z, x, y in needed:
            dest = out_dir / "tiles" / name / str(z) / str(x) / f"{y}.{TILE_EXT.get(name, 'jpg')}"
            if dest.exists():
                counts["cached"] += 1
            else:
                todo.append((z, x, y, dest))
        if name == "naip":
            _download_naip_blocks(session, todo, counts, delay)
        else:
            for z, x, y, dest in todo:
                dest.parent.mkdir(parents=True, exist_ok=True)
                try:
                    time.sleep(delay)
                    response = session.get(url_for(z, x, y), timeout=60)
                    if response.status_code == 200 and response.headers.get("content-type", "").startswith("image/"):
                        dest.write_bytes(response.content)
                        counts["saved"] += 1
                    else:
                        counts["missing"] += 1
                except requests.RequestException:
                    counts["missing"] += 1
        stats[name] = counts
    return stats


DEM_EXPORT = (
    "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
    "?bbox={x0},{y0},{x1},{y1}&bboxSR=3857&imageSR=3857&size={n},{n}&format=tiff&pixelType=F32"
    "&interpolation=RSP_BilinearInterpolation&f=image"
)
DEM_HI_ZOOMS = (15, 16)  # about 3.9 m and 1.9 m per pixel at 36 N; the source data is USGS 3DEP (1 m lidar where flown)
DEM_BLOCK = 4


def _dem_url(z: int, x: int, y: int, span: int) -> str:
    width = 2 * _MERC / 2**z
    return DEM_EXPORT.format(
        x0=-_MERC + x * width, y0=_MERC - (y + span) * width, x1=-_MERC + (x + span) * width, y1=_MERC - y * width,
        n=256 * span,
    )


def terrarium_png(elevation) -> bytes:
    """Encode a float elevation array (metres) as a Terrarium PNG; heights are rounded to 1/8 m so it compresses."""
    import io

    import numpy as np
    from PIL import Image

    v = np.round(np.nan_to_num(elevation, nan=0.0) * 8.0) / 8.0 + 32768.0
    r = np.floor(v / 256.0)
    g = np.floor(v - r * 256.0)
    b = np.floor((v - np.floor(v)) * 256.0)
    buf = io.BytesIO()
    Image.fromarray(np.dstack([r, g, b]).astype("uint8"), "RGB").save(buf, "PNG", optimize=True)
    return buf.getvalue()


def dem_hires_tiles(data: dict[str, Any], radius: int = 1) -> list[tuple[int, int, int]]:
    """z15/z16 tiles covering every z14 tile within ``radius`` of a route or area point, so 3D has no holes."""
    out: set[tuple[int, int, int]] = set()
    for _, x14, y14 in tiles_needed(data, range(14, 15), radius):
        for z in DEM_HI_ZOOMS:
            k = 2 ** (z - 14)
            out.update((z, x14 * k + i, y14 * k + j) for i in range(k) for j in range(k))
    return sorted(out)


def download_dem_hires(data: dict[str, Any], out_dir: Path, *, delay: float = 0.2, radius: int = 1) -> dict[str, int]:
    """Replace the coarse terrain at zoom 15-16 with 3DEP-derived tiles, written next to the zoom 8-14 ones."""
    import io

    import numpy as np
    from PIL import Image

    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    counts = {"tiles": 0, "saved": 0, "cached": 0, "missing": 0}
    needed = dem_hires_tiles(data, radius)
    counts["tiles"] = len(needed)
    blocks: dict[tuple[int, int, int], list] = {}
    for z, x, y in needed:
        dest = out_dir / "tiles" / "dem" / str(z) / str(x) / f"{y}.png"
        if dest.exists():
            counts["cached"] += 1
        else:
            blocks.setdefault((z, x // DEM_BLOCK * DEM_BLOCK, y // DEM_BLOCK * DEM_BLOCK), []).append((x, y, dest))
    for (z, x0, y0), members in sorted(blocks.items()):
        try:
            time.sleep(delay)
            response = session.get(_dem_url(z, x0, y0, DEM_BLOCK), timeout=180)
            if response.status_code != 200:
                counts["missing"] += len(members)
                continue
            grid = np.array(Image.open(io.BytesIO(response.content)), dtype="float32")
        except (requests.RequestException, OSError, ValueError):
            counts["missing"] += len(members)
            continue
        if grid.ndim != 2 or grid.shape[0] != 256 * DEM_BLOCK:
            counts["missing"] += len(members)
            continue
        grid[grid < -1000] = np.nan  # no-data
        for x, y, dest in members:
            left, top = (x - x0) * 256, (y - y0) * 256
            tile = grid[top : top + 256, left : left + 256]
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(terrarium_png(tile))
            counts["saved"] += 1
    return counts


OVERPASS_URL = "https://overpass-api.de/api/interpreter"


def trail_bbox(data: dict[str, Any], pad_deg: float = 0.02) -> tuple[float, float, float, float] | None:
    lats = [r["lat"] for r in data["routes"] + data["areas"] if r.get("lat") is not None]
    lons = [r["lon"] for r in data["routes"] + data["areas"] if r.get("lon") is not None]
    if not lats:
        return None
    return min(lats) - pad_deg, min(lons) - pad_deg, max(lats) + pad_deg, max(lons) + pad_deg


def download_trails(data: dict[str, Any], out_dir: Path) -> dict[str, int]:
    """Fetch footpaths, tracks, roads and trailheads/parking from OpenStreetMap (ODbL) as ``trails.js``.

    One Overpass query for the pack's bounding box; drawn as vector lines in the app, so they stay crisp at any
    zoom and work offline.
    """
    box = trail_bbox(data)
    if box is None:
        return {}
    south, west, north, east = box
    area = f"({south:.5f},{west:.5f},{north:.5f},{east:.5f})"
    query = (
        "[out:json][timeout:120];("
        f'way["highway"~"^(path|track|footway|bridleway|steps)$"]{area};'
        f'way["highway"~"^(primary|secondary|tertiary|unclassified|residential)$"]{area};'
        f'node["highway"="trailhead"]{area};node["amenity"="parking"]{area};way["amenity"="parking"]{area};'
        ");out geom tags;"
    )
    response = None
    for attempt in range(3):  # the public Overpass servers are busy at times
        try:
            response = requests.post(OVERPASS_URL, data={"data": query}, headers={"User-Agent": USER_AGENT}, timeout=180)
            response.raise_for_status()
            break
        except requests.RequestException:
            response = None
            time.sleep(5 * (attempt + 1))
    if response is None:  # keep any trails.js from an earlier build rather than failing the whole pack
        return {"error": 1}
    lines: list[dict[str, Any]] = []
    points: list[dict[str, Any]] = []
    for element in response.json().get("elements", []):
        tags = element.get("tags", {})
        name = tags.get("name")
        if element["type"] == "way" and "geometry" in element:
            coords = [[round(g["lat"], 5), round(g["lon"], 5)] for g in element["geometry"]]
            if tags.get("amenity") == "parking":
                lat = sum(c[0] for c in coords) / len(coords)
                lon = sum(c[1] for c in coords) / len(coords)
                points.append({"k": "parking", "n": name, "lat": round(lat, 5), "lon": round(lon, 5)})
            else:
                kind = "road" if tags.get("highway") in {"primary", "secondary", "tertiary", "unclassified", "residential"} else "trail"
                lines.append({"k": kind, "n": name, "c": coords})
        elif element["type"] == "node":
            kind = "trailhead" if tags.get("highway") == "trailhead" else "parking"
            points.append({"k": kind, "n": name, "lat": round(element["lat"], 5), "lon": round(element["lon"], 5)})
    (out_dir / "trails.js").write_text(
        "window.TRAILS = " + json.dumps({"lines": lines, "points": points}, separators=(",", ":")) + ";\n"
    )
    return {"lines": len(lines), "points": len(points)}


PADUS_URL = "https://services.arcgis.com/v01gqwM5QqNysAAi/ArcGIS/rest/services/PADUS_Protected_Areas_National/FeatureServer/0/query"
# National and state parks and monuments, conservation and recreation areas, national forests, wilderness, wildlife
# refuges, state parks, and the land where access is restricted (military, tribal).
BOUNDARY_TYPES = ("NP", "NM", "NCA", "NRA", "NF", "NG", "WA", "WSA", "ACEC", "NWR", "RNA", "SP", "SRA", "SCA", "SW", "MIL", "TRIBL")


def _rings(geometry: dict[str, Any]) -> list[list[list[float]]]:
    polys = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    return [[[round(y, 4), round(x, 4)] for x, y in ring] for poly in polys for ring in poly]


def download_boundaries(data: dict[str, Any], out_dir: Path) -> dict[str, int]:
    """Fetch protected-area and restricted-land boundaries from USGS PAD-US (public domain) as ``boundaries.js``.

    Only the types in ``BOUNDARY_TYPES`` that touch the pack's bounding box; simplified on the server (about 20 m for
    ordinary areas, 100 m for very large ones such as national forests) so the file stays small.
    """
    box = trail_bbox(data, pad_deg=0.03)
    if box is None:
        return {}
    south, west, north, east = box
    types = ",".join(f"'{t}'" for t in BOUNDARY_TYPES)
    features: dict[str, dict[str, Any]] = {}
    for where, offset in ((f"Des_Tp IN ({types}) AND GIS_Acres < 300000", 0.0002), (f"Des_Tp IN ({types}) AND GIS_Acres >= 300000", 0.001)):
        params = {
            "where": where, "geometry": f"{west},{south},{east},{north}", "geometryType": "esriGeometryEnvelope", "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects", "outFields": "Unit_Nm,Des_Tp,Mang_Name,GIS_Acres", "outSR": "4326",
            "maxAllowableOffset": offset, "geometryPrecision": 4, "returnGeometry": "true", "f": "geojson",
        }
        response = None
        for attempt in range(3):
            try:
                response = requests.get(PADUS_URL, params=params, headers={"User-Agent": USER_AGENT}, timeout=120)
                response.raise_for_status()
                break
            except requests.RequestException:
                response = None
                time.sleep(5 * (attempt + 1))
        if response is None:
            return {"error": 1}
        for feature in response.json().get("features", []):
            props, geometry = feature["properties"], feature.get("geometry")
            if not geometry or geometry["type"] not in {"Polygon", "MultiPolygon"}:
                continue
            if int(props.get("GIS_Acres") or 0) < 200:  # slivers and tiny reserves just clutter the map
                continue
            key = f"{props['Des_Tp']}|{props['Unit_Nm']}"
            if key in features:  # the same unit can come back in several pieces
                features[key]["p"].extend(_rings(geometry))
                continue
            features[key] = {"n": props["Unit_Nm"], "t": props["Des_Tp"], "m": props["Mang_Name"], "a": int(props.get("GIS_Acres") or 0), "p": _rings(geometry)}
    (out_dir / "boundaries.js").write_text("window.BOUNDARIES = " + json.dumps(list(features.values()), separators=(",", ":")) + ";\n", encoding="utf-8")
    return {"areas": len(features), "points": sum(len(r) for f in features.values() for r in f["p"])}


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
    data["tiles"] = sorted(p.name for p in (out_dir / "tiles").iterdir()) if (out_dir / "tiles").is_dir() else []
    data["tileMaxNative"] = MAX_NATIVE_ZOOM
    data["naipMaxZoom"] = NAIP_MAX_ZOOM
    data["hasTrails"] = (out_dir / "trails.js").exists()
    data["hasBoundaries"] = (out_dir / "boundaries.js").exists()
    data["demMaxZoom"] = 16 if any((out_dir / "tiles" / "dem" / "16").glob("*/*.png")) else 14
    (out_dir / "data.js").write_text(
        "window.PACK = " + json.dumps(data, separators=(",", ":"), allow_nan=False) + ";\n",
        encoding="utf-8",
    )
    write_pack_meta(out_dir, data)


def write_pack_meta(out_dir: Path, data: dict[str, Any] | None = None, label: str | None = None) -> dict[str, Any]:
    """Write ``meta.json``: a tiny summary (label, extent, counts) so the app can place every pack on the overview map
    without loading each pack's multi-megabyte ``data.js``."""
    if data is None:
        text = (out_dir / "data.js").read_text(encoding="utf-8")
        data = json.loads(text[text.index("{") : text.rindex("};") + 1])
    pts = [(r["lat"], r["lon"]) for r in data["routes"] if r.get("lat") is not None and r.get("lon") is not None]
    pts += [(a["lat"], a["lon"]) for a in data["areas"] if a.get("lat") is not None and a.get("lon") is not None]
    if not pts:
        raise ValueError("pack has no positioned routes or areas")
    lats, lons = [p[0] for p in pts], [p[1] for p in pts]
    root_name = data["root"]["name"]
    previous = out_dir / "meta.json"
    if label is None and previous.exists():  # keep a label that was set by hand
        label = json.loads(previous.read_text(encoding="utf-8")).get("label")
    default_label = root_name.removesuffix(" Climbing").removesuffix(" NCA").strip()
    meta = {
        "name": out_dir.name,
        "label": label or default_label,
        "root": root_name,
        "bounds": [min(lats), min(lons), max(lats), max(lons)],
        "center": [(min(lats) + max(lats)) / 2, (min(lons) + max(lons)) / 2],
        "routes": len(data["routes"]),
        "walls": sum(1 for a in data["areas"] if a.get("lat") is not None),
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=1) + "\n", encoding="utf-8")
    return meta


def apply_profile(data: dict[str, Any], profile: str, photos_per_route: int = 2) -> None:
    """``slim`` keeps every topo plus the first few other photos per route, and drops area-level plain photos."""
    if profile != "slim":
        return
    seen: dict[str, int] = {}
    kept = []
    for photo in data["photos"]:
        if photo["kind"] == "topo":
            kept.append(photo)
        elif photo["pt"] == "route" and seen.get(photo["pid"], 0) < photos_per_route:
            seen[photo["pid"]] = seen.get(photo["pid"], 0) + 1
            kept.append(photo)
    data["photos"] = kept


def build_pack(
    area_identifiers: list[str],
    out_dir: Path,
    *,
    name: str | None = None,
    profile: str = "full",
    download: bool = True,
    delay: float = 0.2,
    tiles: bool = True,
    trails: bool = True,
    boundaries: bool = True,
    hires_terrain: bool = True,
) -> dict[str, Any]:
    data = collect_pack_data(area_identifiers, name)
    apply_profile(data, profile)
    stats = download_photos(data, out_dir, delay=delay) if download else {}
    tile_stats = download_tiles(data, out_dir, sources=("topo",) if profile == "slim" else tuple(TILE_SOURCES)) if tiles else {}
    out_dir.mkdir(parents=True, exist_ok=True)
    if tiles and hires_terrain and profile != "slim":
        tile_stats["dem_hires"] = download_dem_hires(data, out_dir, delay=delay)
    trail_stats = download_trails(data, out_dir) if trails else {}
    boundary_stats = download_boundaries(data, out_dir) if boundaries else {}
    write_pack(data, out_dir)
    return {"root": data["root"]["name"], "areas": len(data["areas"]), "routes": len(data["routes"]),
            "photos": len(data["photos"]), "topos": sum(p["kind"] == "topo" for p in data["photos"]),
            "comments": len(data["comments"]), "download": stats, "tiles": tile_stats, "trails": trail_stats, "boundaries": boundary_stats}
