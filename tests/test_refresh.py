"""Offline tests for the refresh-area building blocks (no network)."""

from __future__ import annotations

import json
from pathlib import Path

from mountainproject.domain.models import RouteRecord
from mountainproject.scraper.refresh import (
    PAGE_SIZE,
    IncrementalRouteStatsFetcher,
    find_new_photos,
    sized_photo_url,
)
from mountainproject.scraper.route_stats import parse_route_stats_bundle
from mountainproject.scraper.sitemap import parse_sitemap_entries


class FakeResponse:
    def __init__(self, text: str) -> None:
        self.text = text


class FakeClient:
    """Serves paginated stats payloads from a dict of endpoint name -> list of items."""

    def __init__(self, data: dict[str, list[dict]]) -> None:
        self.data = data
        self.requests: list[tuple[str, int]] = []

    def clone(self) -> "FakeClient":
        return self

    def fetch_text(self, url: str, params: dict | None = None) -> FakeResponse:
        endpoint = url.rsplit("/", 1)[-1]
        page = params["page"]
        per_page = params["per_page"]
        items = self.data[endpoint]
        last_page = max(1, -(-len(items) // per_page))
        self.requests.append((endpoint, page))
        payload = {
            "data": items[(page - 1) * per_page : page * per_page],
            "total": len(items),
            "current_page": page,
            "last_page": last_page,
            "next_page_url": "next" if page < last_page else None,
        }
        return FakeResponse(json.dumps(payload))


def make_route() -> RouteRecord:
    route = RouteRecord.__new__(RouteRecord)
    route.route_id = "1"
    route.url = "https://www.mountainproject.com/route/1/test"
    return route


def items(count: int, prefix: str = "") -> list[dict]:
    return [
        {"id": f"{prefix}{n}", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z", "user": {}}
        for n in range(count)
    ]


def make_fetcher(data: dict[str, list[dict]], prior_data: dict[str, list[dict]], **kwargs):
    client = FakeClient(data)
    route = make_route()
    prior = parse_route_stats_bundle(
        route,
        stars_items=prior_data["stars"],
        rating_items=prior_data["ratings"],
        todo_items=prior_data["todos"],
        tick_items=prior_data["ticks"],
    )
    fetcher = IncrementalRouteStatsFetcher(client, workers=1, load_prior=lambda _id: prior, **kwargs)
    return fetcher, client, route


def test_long_list_with_same_count_is_kept_without_downloading_more_pages() -> None:
    base = {name: items(3) for name in ("stars", "ratings", "todos")} | {"ticks": items(PAGE_SIZE + 50)}
    fetcher, client, route = make_fetcher(base, base)
    bundle = fetcher.fetch_for_route(route)
    assert len(bundle.ticks) == PAGE_SIZE + 50
    assert fetcher.stats["ticks_lists_kept"] == 1
    assert [r for r in client.requests if r[0] == "ticks"] == [("ticks", 1)]


def test_changed_long_list_is_downloaded_fully_and_new_rows_counted() -> None:
    prior = {name: items(3) for name in ("stars", "ratings", "todos")} | {"ticks": items(PAGE_SIZE + 50)}
    live = dict(prior) | {"ticks": items(PAGE_SIZE + 53)}
    fetcher, _client, route = make_fetcher(live, prior)
    bundle = fetcher.fetch_for_route(route)
    assert len(bundle.ticks) == PAGE_SIZE + 53
    assert bundle.summary.ticks_count == PAGE_SIZE + 53
    assert fetcher.stats["ticks_added"] == 3
    assert fetcher.stats["ticks_lists_downloaded"] == 1


def test_short_lists_are_always_replaced_with_the_live_copy() -> None:
    prior = {name: items(2) for name in ("stars", "ratings", "todos", "ticks")}
    live = dict(prior) | {"stars": items(2, prefix="x")}
    fetcher, _client, route = make_fetcher(live, prior)
    bundle = fetcher.fetch_for_route(route)
    assert {star.stat_id for star in bundle.stars} == {"x0", "x1"}
    assert fetcher.stats["stars_added"] == 2 and fetcher.stats["stars_removed"] == 2


def test_force_full_ignores_prior() -> None:
    prior = {name: items(PAGE_SIZE + 1) for name in ("stars", "ratings", "todos", "ticks")}
    fetcher, client, route = make_fetcher(prior, prior, force_full=True)
    # Falls back to the base class, which downloads every page of every list.
    bundle = fetcher.fetch_for_route(route)
    assert len(bundle.stars) == PAGE_SIZE + 1
    assert fetcher.stats["routes_without_prior_stats"] == 1
    assert ("stars", 2) in client.requests


def test_sized_photo_url_swaps_size_and_drops_cache_query() -> None:
    url = "https://mountainproject.com/assets/photos/climb/1_smallMed_99.jpg?cache=5"
    assert sized_photo_url(url, "medium") == "https://mountainproject.com/assets/photos/climb/1_medium_99.jpg"
    assert sized_photo_url("https://example.com/x.jpg", "medium") is None
    assert sized_photo_url(None, "large") is None


def write_photos(directory: Path, rows: list[dict]) -> None:
    directory.mkdir(parents=True)
    (directory / "photos.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))


def photo(photo_id: str, parent_id: str) -> dict:
    return {
        "photo_id": photo_id,
        "parent_type": "route",
        "parent_id": parent_id,
        "parent_url": f"https://www.mountainproject.com/route/{parent_id}/x",
        "photo_page_url": f"https://www.mountainproject.com/photo/{photo_id}/x",
        "title": None,
        "thumbnail_url": f"https://mountainproject.com/assets/photos/climb/{photo_id}_smallMed_1.jpg?cache=1",
    }


def test_find_new_photos_only_reports_ids_missing_from_other_exports(tmp_path: Path) -> None:
    write_photos(tmp_path / "old", [photo("10", "1"), photo("11", "1"), photo("99", "other")])
    write_photos(tmp_path / "fresh", [photo("10", "1"), photo("12", "1")])
    new = find_new_photos(tmp_path, tmp_path / "fresh")
    assert [row["photo_id"] for row in new] == ["12"]
    assert new[0]["medium_url"].endswith("12_medium_1.jpg")


def test_parse_sitemap_entries_extracts_kind_id_and_lastmod() -> None:
    xml = (
        "<urlset><url><loc>https://www.mountainproject.com/route/7/foo</loc><lastmod>2026-12-01</lastmod></url>"
        "<url><loc>https://www.mountainproject.com/area/8/bar</loc></url></urlset>"
    )
    assert parse_sitemap_entries(xml) == [
        {"kind": "route", "id": "7", "url": "https://www.mountainproject.com/route/7/foo", "lastmod": "2026-12-01"},
        {"kind": "area", "id": "8", "url": "https://www.mountainproject.com/area/8/bar", "lastmod": None},
    ]


def test_catalog_scan_is_complete_before_any_thread_reads_it(tmp_path: Path) -> None:
    import threading

    from mountainproject.storage.catalog import ExportCatalog

    for index in range(40):
        stats_dir = tmp_path / f"export_{index}" / "route_stats"
        stats_dir.mkdir(parents=True)
        (tmp_path / f"export_{index}" / "routes.jsonl").write_text("")
        (stats_dir / f"{index}.json").write_text(json.dumps({"summary": {"route_id": str(index)}}))
    catalog = ExportCatalog(root=tmp_path)
    results: list[bool] = []
    threads = [
        threading.Thread(target=lambda n=n: results.append(catalog.has_route_stats(str(n)))) for n in range(40)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert all(results) and len(results) == 40


# --- newest export wins -------------------------------------------------------------------------

def manifest(finished: str, *, refresh: bool = False) -> dict:
    return {"finished_at": finished} | ({"refresh": {"area_url": "x"}} if refresh else {})


def test_priority_refresh_beats_originals_newest_first_then_specific_then_earliest() -> None:
    from mountainproject.reader.loaders import export_ranks

    ranks = export_ranks(
        {
            "europe": manifest("2026-06-01T00:00:00+00:00"),  # continent root: lowest of the originals
            "utah": manifest("2026-07-01T00:00:00+00:00"),
            "joshua_tree": manifest("2026-06-10T00:00:00+00:00"),
            "refresh_old": manifest("2026-12-01T00:00:00+00:00", refresh=True),
            "refresh_new": manifest("2026-12-09T00:00:00+00:00", refresh=True),
        }
    )
    assert sorted(ranks, key=ranks.get) == ["refresh_new", "refresh_old", "joshua_tree", "utah", "europe"]


def test_prefer_best_export_takes_whole_parents_from_one_export() -> None:
    import pandas as pd

    from mountainproject.reader.loaders import prefer_best_export

    frame = pd.DataFrame(
        {
            "output_name": ["old", "old", "fresh", "old"],
            "route_id": ["1", "1", "1", "2"],
            "tick_id": ["a", "b", "c", "d"],
        }
    )
    kept = prefer_best_export(frame, ["route_id"], {"fresh": 0, "old": 1})
    assert sorted(kept["tick_id"]) == ["c", "d"]  # route 1 only from fresh; route 2 only exists in old


def test_climbing_index_dedup_prefers_refresh_then_specific_export() -> None:
    import pandas as pd

    from mountainproject.reader.export_climbing_index import _dedup_areas

    areas = pd.DataFrame(
        {
            "output_name": ["europe", "utah", "refresh_utah", "europe"],
            "area_id": ["1", "1", "1", "2"],
            "name": ["from europe", "from utah", "from refresh", "only europe"],
        }
    )
    areas.attrs["export_ranks"] = {"refresh_utah": 0, "utah": 1, "europe": 2}
    kept = _dedup_areas(areas).set_index("area_id")["name"].to_dict()
    assert kept == {"1": "from refresh", "2": "only europe"}


def test_catalog_serves_latest_refresh_stats_first(tmp_path: Path) -> None:
    from mountainproject.storage.catalog import ExportCatalog

    for name, route_count, refresh in (("alabama", 1, False), ("zzz_refresh", 9, True)):
        directory = tmp_path / name
        (directory / "route_stats").mkdir(parents=True)
        (directory / "routes.jsonl").write_text("")
        (directory / "manifest.json").write_text(
            json.dumps({"finished_at": "2026-12-01T00:00:00+00:00", "start_url": f"https://x/{name}"}
                       | ({"refresh": {}} if refresh else {}))
        )
        (directory / "route_stats" / "5.json").write_text(
            json.dumps({"summary": {"route_id": "5", "ticks_count": route_count}})
        )
    bundle = ExportCatalog(root=tmp_path).load_route_stats("5")
    assert bundle is not None and bundle.summary.ticks_count == 9


def test_hardware_subpages_are_not_treated_as_areas_or_routes() -> None:
    from bs4 import BeautifulSoup

    from mountainproject.scraper.extract import is_hardware_page_url, parse_child_area_urls

    assert is_hardware_page_url("https://www.mountainproject.com/route/hardware/1/x")
    assert not is_hardware_page_url("https://www.mountainproject.com/route/1/x")
    html = (
        '<a href="/area/2/child">c</a><a href="/area/hardware/3/other">h</a>'
        '<a href="/area/hardware/details/3/other">d</a>'
    )
    urls = parse_child_area_urls(
        BeautifulSoup(html, "html.parser"),
        page_url="https://www.mountainproject.com/area/1/top",
        current_area_id="1",
        breadcrumb_urls=[],
    )
    assert urls == ["https://www.mountainproject.com/area/2/child"]


def test_load_exports_drops_stored_hardware_records(tmp_path: Path) -> None:
    from mountainproject.reader.loaders import load_exports

    for name, url, title in (
        ("aaa", "https://www.mountainproject.com/route/hardware/7/r", "Fixed Hardware for R"),
        ("zzz", "https://www.mountainproject.com/route/7/r", "R"),
    ):
        directory = tmp_path / name
        directory.mkdir()
        (directory / "manifest.json").write_text(json.dumps({"finished_at": "2026-01-01T00:00:00+00:00"}))
        (directory / "routes.jsonl").write_text(json.dumps({"route_id": "7", "url": url, "name": title}) + "\n")
    data = load_exports(export_root=tmp_path, project_root=tmp_path, select_all=True, open_duckdb=False, tables=("routes",), dedupe=True)
    assert list(data.routes["name"]) == ["R"]


def test_child_rows_follow_the_winning_parent_export(tmp_path: Path) -> None:
    from mountainproject.reader.loaders import load_exports

    old = tmp_path / "old"
    fresh = tmp_path / "fresh"
    for directory in (old, fresh):
        directory.mkdir()
    (old / "manifest.json").write_text(json.dumps({"finished_at": "2026-01-01T00:00:00+00:00"}))
    (fresh / "manifest.json").write_text(
        json.dumps({"finished_at": "2026-02-01T00:00:00+00:00", "refresh": {"area_url": "x"}})
    )
    for directory in (old, fresh):
        (directory / "areas.jsonl").write_text(
            json.dumps({"area_id": "1", "url": "https://www.mountainproject.com/area/1/a", "name": "A"}) + "\n"
        )
    photo = {"photo_id": "9", "parent_type": "area", "parent_id": "1", "thumbnail_url": "u"}
    (old / "photos.jsonl").write_text(json.dumps(photo) + "\n")
    (fresh / "photos.jsonl").write_text("")  # the refreshed area no longer has any photos
    data = load_exports(
        export_root=tmp_path, project_root=tmp_path, select_all=True,
        open_duckdb=False, tables=("areas", "photos"), dedupe=True,
    )
    assert data.photos.empty


def test_pack_grades_and_photo_helpers() -> None:
    from mountainproject.pack.builder import photo_kind, sized_url
    from mountainproject.pack.grades import parse_grade

    easy, hard = parse_grade("5.9 YDS 5c French"), parse_grade("5.10a YDS 6a French")
    assert easy[1] == hard[1] == "yds" and easy[2] < hard[2]
    assert parse_grade("5.10a/b YDS")[2] > parse_grade("5.10a YDS")[2]
    assert parse_grade("V3 YDS")[:2] == ("V3", "v")
    assert parse_grade("V-easy YDS")[2] < parse_grade("V0 YDS")[2]
    assert parse_grade("Easy 5th")[1] is None
    url = "https://mountainproject.com/assets/photos/climb/1_smallMed_2_topo.jpg?cache=3"
    assert photo_kind(url) == "topo" and photo_kind(url.replace("_topo", "")) == "photo"
    assert sized_url(url, "medium") == "https://mountainproject.com/assets/photos/climb/1_medium_2_topo.jpg"


def test_pack_order_neighbours_and_naip_tiles() -> None:
    import pandas as pd

    from mountainproject.pack.builder import _naip_url, assign_order, mark_coordinate_outliers, tile_xy

    areas = pd.DataFrame([{
        "route_urls": ["u/b", "u/a", "u/c"], "child_area_urls": ["w/2", "w/1"],
    }])
    routes = [{"url": f"u/{k}", "n": k, "area": "A"} for k in "abc"]
    walls = [{"url": "w/1", "n": "one", "parent": "P"}, {"url": "w/2", "n": "two", "parent": "P"}]
    assign_order(walls, routes, areas)
    assert [r["n"] for r in sorted(routes, key=lambda r: r["ord"])] == ["b", "a", "c"]  # page order, not alphabetical
    assert [w["n"] for w in sorted(walls, key=lambda w: w["ord"])] == ["two", "one"]

    rows = [{"lat": 36.0 + i * 0.001, "lon": -115.4} for i in range(10)] + [{"lat": 25.0, "lon": -77.0}]
    assert mark_coordinate_outliers([], rows) == 1 and rows[-1]["lat"] is None and rows[0]["lat"] is not None

    x, y = tile_xy(34.3081, -116.8786, 18)
    url = _naip_url(18, x, y)
    assert "USGSNAIPImagery" in url and "bboxSR=3857" in url and "size=256,256" in url


def test_terrarium_encoding_roundtrip():
    import numpy as np

    from mountainproject.pack.builder import terrarium_png

    import io
    from PIL import Image

    elev = np.array([[0.0, 1234.5], [-12.25, 2499.125]], dtype="float32")
    a = np.array(Image.open(io.BytesIO(terrarium_png(elev))), dtype="float32")
    decoded = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    assert np.allclose(decoded, elev)
