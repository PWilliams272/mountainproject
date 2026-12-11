"""Refresh one area (and everything under it) without re-pulling the whole database.

``refresh-area`` re-crawls an area subtree into a *new*, self-contained export directory
(``data/exports/<slug>_refresh_<YYYYMMDD>``) and, for each route, only re-downloads the stats
lists (stars, suggested ratings, to-dos, ticks) whose live count no longer matches what an
earlier export holds. It then reports new/removed areas and routes and lists new photo URLs,
optionally downloading those photos.

How "unchanged" is decided: the stats API ignores date filters and is not consistently
ordered, so each list is probed with one request (``per_page=250``). A list of at most 250 rows
is simply replaced by the live copy. A longer list is kept as-is when its live ``total`` equals
the stored count and is re-downloaded in full otherwise. An edit to an existing row, or one add
plus one delete between runs, therefore goes unnoticed on long lists; pass ``--full-stats`` to
force a complete re-download.
"""

from __future__ import annotations

import json
import threading
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from time import perf_counter
from typing import Callable, Literal

import duckdb
import typer

from ..domain.models import RouteRecord, RouteStatsBundle
from ..storage.catalog import ExportCatalog
from ..storage.exporters import JsonExporter
from ..storage.structured_store import StructuredLocalStore
from .client import MountainProjectClient
from .crawler import CrawlOptions, MountainProjectCrawler
from .extract import canonical_page_url
from .progress import create_progress_reporter, format_elapsed
from .route_stats import parse_route_stats_bundle
from .route_stats_fetcher import RouteStatsFetcher
from .sitemap import DEFAULT_DATA_DIR, EXPORT_ROOT, load_local_index, resolve_area

# (API endpoint, RouteStatsBundle attribute, id attribute on the record)
STATS_LISTS = (
    ("stars", "stars", "stat_id"),
    ("ratings", "suggested_ratings", "rating_id"),
    ("todos", "todos", "todo_id"),
    ("ticks", "ticks", "tick_id"),
)
PAGE_SIZE = 250
PhotoSize = Literal["none", "medium", "large"]


class IncrementalRouteStatsFetcher(RouteStatsFetcher):
    """Route stats fetcher that reuses a stored list when its live count is unchanged."""

    def __init__(
        self,
        client: MountainProjectClient,
        *,
        workers: int,
        load_prior: Callable[[str], RouteStatsBundle | None],
        force_full: bool = False,
    ) -> None:
        super().__init__(client, workers=workers)
        self._load_prior = load_prior
        self._force_full = force_full
        self._lock = threading.Lock()
        self.stats: Counter[str] = Counter()

    def fetch_for_route(self, route: RouteRecord) -> RouteStatsBundle:
        """Return live stats for ``route``, re-downloading only the lists whose count changed."""
        prior = None if self._force_full else self._load_prior(route.route_id)
        if prior is None:
            self._bump("routes_without_prior_stats")
            return super().fetch_for_route(route)

        base_url = f"https://www.mountainproject.com/api/v2/routes/{route.route_id}"
        fetched: dict[str, list[dict]] = {}
        kept: set[str] = set()
        for endpoint, attribute, _ in STATS_LISTS:
            items = self._fetch_unless_count_matches(
                f"{base_url}/{endpoint}", len(getattr(prior, attribute))
            )
            if items is None:
                kept.add(attribute)
            else:
                fetched[attribute] = items

        bundle = parse_route_stats_bundle(
            route,
            stars_items=fetched.get("stars", []),
            rating_items=fetched.get("suggested_ratings", []),
            todo_items=fetched.get("todos", []),
            tick_items=fetched.get("ticks", []),
        )
        for _, attribute, id_attribute in STATS_LISTS:
            if attribute in kept:
                setattr(bundle, attribute, getattr(prior, attribute))
                self._bump(f"{attribute}_lists_kept")
                continue
            old_ids = {getattr(record, id_attribute) for record in getattr(prior, attribute)}
            new_ids = {getattr(record, id_attribute) for record in getattr(bundle, attribute)}
            self._bump(f"{attribute}_lists_downloaded")
            self._bump(f"{attribute}_added", len(new_ids - old_ids))
            self._bump(f"{attribute}_removed", len(old_ids - new_ids))
        bundle.summary.stars_count = len(bundle.stars)
        bundle.summary.suggested_ratings_count = len(bundle.suggested_ratings)
        bundle.summary.todos_count = len(bundle.todos)
        bundle.summary.ticks_count = len(bundle.ticks)
        return bundle

    def _fetch_unless_count_matches(self, url: str, prior_count: int) -> list[dict] | None:
        """Fetch a stats list, or return ``None`` to keep the stored one (long list, same count)."""
        client = self._client_for_current_thread()
        page = 1
        items: list[dict] = []
        while True:
            payload = json.loads(client.fetch_text(url, params={"per_page": PAGE_SIZE, "page": page}).text)
            if page == 1:
                total = payload.get("total")
                if total is not None and total > PAGE_SIZE and total == prior_count:
                    return None
            items.extend(payload.get("data") or [])
            current_page = payload.get("current_page") or page
            last_page = payload.get("last_page") or page
            if current_page >= last_page or not payload.get("next_page_url"):
                return items
            page += 1

    def _bump(self, key: str, amount: int = 1) -> None:
        with self._lock:
            self.stats[key] += amount


def sized_photo_url(thumbnail_url: str | None, size: str) -> str | None:
    """Derive a larger image URL from a ``smallMed`` thumbnail URL (same photo, other size)."""
    if not thumbnail_url or "_smallMed_" not in thumbnail_url:
        return None
    return thumbnail_url.split("?", 1)[0].replace("_smallMed_", f"_{size}_", 1)


def find_new_photos(export_root: Path, output_dir: Path) -> list[dict]:
    """Photos in ``output_dir`` whose id appears in no other export for the same parents."""
    photos_path = output_dir / "photos.jsonl"
    if not photos_path.exists() or photos_path.stat().st_size == 0:
        return []
    columns = {
        "photo_id": "VARCHAR",
        "parent_type": "VARCHAR",
        "parent_id": "VARCHAR",
        "parent_url": "VARCHAR",
        "photo_page_url": "VARCHAR",
        "title": "VARCHAR",
        "thumbnail_url": "VARCHAR",
    }
    others = [
        path.as_posix()
        for path in export_root.glob("*/photos.jsonl")
        if path.parent.resolve() != output_dir.resolve() and path.stat().st_size > 0
    ]
    con = duckdb.connect()
    con.execute(
        "CREATE TABLE fresh AS SELECT * FROM read_json(?, format='newline_delimited', columns=?)",
        [photos_path.as_posix(), columns],
    )
    if others:
        con.execute(
            "CREATE TABLE known AS SELECT DISTINCT photo_id FROM "
            "read_json(?, format='newline_delimited', columns={'photo_id':'VARCHAR','parent_id':'VARCHAR'}) "
            "WHERE parent_id IN (SELECT parent_id FROM fresh)",
            [others],
        )
        query = "SELECT DISTINCT ON (photo_id) * FROM fresh WHERE photo_id NOT IN (SELECT photo_id FROM known)"
    else:
        query = "SELECT DISTINCT ON (photo_id) * FROM fresh"
    rows = con.execute(query).df().to_dict("records")
    con.close()
    for row in rows:
        row["medium_url"] = sized_photo_url(row["thumbnail_url"], "medium")
        row["large_url"] = sized_photo_url(row["thumbnail_url"], "large")
    return rows


def refresh_area(
    area: str = typer.Argument(..., help="Area URL, area_id, or exact area name (as in the local index)."),
    output_dir: Path | None = typer.Option(
        None, help="New export directory. Defaults to data/exports/<area-slug>_refresh_<YYYYMMDD>."
    ),
    catalog_root: Path = typer.Option(EXPORT_ROOT, help="Directory holding the earlier exports to compare against."),
    pages: Literal["all", "new-only"] = typer.Option(
        "all",
        help="'all' re-fetches every area/route page and its comments (picks up edited text and new "
        "photos). 'new-only' re-fetches area pages and only routes not already stored.",
    ),
    full_stats: bool = typer.Option(False, "--full-stats", help="Re-download every stats list instead of reusing unchanged ones."),
    download_photos: PhotoSize = typer.Option("none", help="Download the NEW photos at this size (medium ~120 KB, large ~580 KB)."),
    fetch_comments: bool = typer.Option(True, "--fetch-comments/--no-fetch-comments"),
    delay_seconds: float = typer.Option(0.1, min=0.0, help="Global minimum delay between uncached requests."),
    route_workers: int = typer.Option(8, min=1),
    route_stats_workers: int = typer.Option(8, min=1),
    progress: bool = typer.Option(True, "--progress/--no-progress"),
    dry_run: bool = typer.Option(False, "--dry-run", help="Resolve the area and print the plan; make no requests."),
    auth_credentials_file: Path | None = typer.Option(None, "--auth-credentials-file"),
    login_email: str | None = typer.Option(None, "--login-email", envvar="MOUNTAINPROJECT_EMAIL"),
    login_password: str | None = typer.Option(None, "--login-password", envvar="MOUNTAINPROJECT_PASSWORD"),
    user_agent: str = typer.Option("Mozilla/5.0", help="User-Agent header to send with requests."),
) -> None:
    """Refresh one area subtree into a new export, re-downloading only what changed."""
    from .cli import _default_export_name, _resolve_auth_credentials_file

    local = load_local_index(catalog_root, DEFAULT_DATA_DIR, rebuild=False)
    if area.startswith("http"):
        area_url = canonical_page_url(area)
        known = local[(local["kind"] == "area") & (local["url"] == area_url)]
        area_name = str(known.iloc[0]["name"]) if len(known) else area_url
    else:
        row = resolve_area(local, area)
        area_url, area_name = str(row["url"]), str(row["name"])

    def under(frame):
        return frame[
            (frame["url"] == area_url)
            | frame["breadcrumb_urls"].apply(lambda v: hasattr(v, "__len__") and area_url in list(v))
        ]

    stored = under(local)
    stored_areas = set(stored.loc[stored["kind"] == "area", "id"])
    stored_routes = set(stored.loc[stored["kind"] == "route", "id"])
    output_dir = output_dir or catalog_root / f"{_default_export_name(area_url)}_refresh_{datetime.now(timezone.utc):%Y%m%d}"
    requests_estimate = len(stored_areas) * (2 if fetch_comments else 1) + len(stored_routes) * (
        (2 if fetch_comments else 1) if pages == "all" else 0
    ) + len(stored_routes) * 4
    typer.echo(f"Area: {area_name} <{area_url}>")
    typer.echo(f"Stored locally: {len(stored_areas):,} areas, {len(stored_routes):,} routes (oldest scrape {stored['pulled_at'].min()})")
    typer.echo(f"Output: {output_dir}")
    typer.echo(f"Minimum requests (no new routes, nothing changed): ~{requests_estimate:,}")
    if dry_run:
        return
    if output_dir.exists() and any(output_dir.iterdir()):
        raise typer.BadParameter(f"{output_dir} already exists and is not empty; pass --output-dir.")

    credentials_file = _resolve_auth_credentials_file(
        auth_credentials_file=auth_credentials_file, login_email=login_email, login_password=login_password, cookie=None
    )
    if credentials_file is not None:
        payload = json.loads(credentials_file.read_text(encoding="utf-8"))
        login_email = login_email or payload.get("email")
        login_password = login_password or payload.get("password")
    if bool(login_email) != bool(login_password):
        raise typer.BadParameter("Provide both login credentials or neither.")
    auth_mode = "login" if login_email else "anonymous"
    if auth_mode != "login":
        typer.echo("Warning: not logged in, so earlier (logged-in) exports cannot be reused for stats; "
                   "every route's stats will be downloaded in full.")

    started = perf_counter()
    output_dir.mkdir(parents=True, exist_ok=True)
    client = MountainProjectClient(
        delay_seconds=delay_seconds,
        cache_dir=output_dir / ".cache" / "http",
        user_agent=user_agent,
        login_email=login_email,
        login_password=login_password,
        cache_mode="ephemeral",
        log=typer.echo,
    )
    catalog = ExportCatalog(root=catalog_root, current_output_dir=output_dir, auth_mode=auth_mode)
    exporter = JsonExporter(output_dir, reset_jsonl=True, reuse_catalog=catalog)
    fetcher = IncrementalRouteStatsFetcher(
        client, workers=route_stats_workers, load_prior=catalog.load_route_stats, force_full=full_stats
    )
    with create_progress_reporter(progress) as reporter:
        crawler = MountainProjectCrawler(
            client=client,
            exporter=exporter,
            options=CrawlOptions(
                max_depth=None,
                fetch_comments=fetch_comments,
                fetch_route_stats=True,
                skip_existing_route_stats=False,
                reuse_existing_data=False,
                reuse_existing_routes=(pages == "new-only"),
                route_workers=route_workers,
                route_stats_workers=route_stats_workers,
            ),
            log=lambda message: reporter.log(message) if progress and not message.startswith(("Scraping", "Reusing", "Skipping out")) else None,
            progress=reporter,
            route_stats_fetcher=fetcher,
        )
        manifest = crawler.crawl_area_tree(area_url)

    refreshed_areas = {path.stem for path in exporter.areas_dir.glob("*.json")}
    refreshed_routes = {path.stem for path in exporter.routes_dir.glob("*.json")}
    new_photos = find_new_photos(catalog_root, output_dir)
    if new_photos:
        (output_dir / "new_photos.jsonl").write_text(
            "".join(json.dumps(row, default=str) + "\n" for row in new_photos), encoding="utf-8"
        )
    downloaded = 0
    if download_photos != "none":
        for row in new_photos:
            url = row.get(f"{download_photos}_url")
            if url:
                client.download_file(url, exporter.images_dir / f"{row['photo_id']}_{download_photos}.jpg")
                downloaded += 1

    manifest["refresh"] = {
        "area_url": area_url,
        "pages": pages,
        "full_stats": full_stats,
        "new_areas": len(refreshed_areas - stored_areas),
        "removed_areas": len(stored_areas - refreshed_areas),
        "new_routes": len(refreshed_routes - stored_routes),
        "removed_routes": len(stored_routes - refreshed_routes),
        "new_photos": len(new_photos),
        "photos_downloaded": downloaded,
        "stats": dict(fetcher.stats),
    }
    manifest["auth_mode"] = auth_mode
    manifest["catalog_root"] = str(catalog_root)
    manifest["reuse_catalog"] = True
    manifest["structured_storage"] = StructuredLocalStore(output_dir).sync(manifest)
    exporter.write_manifest(manifest)

    refresh = manifest["refresh"]
    typer.echo(f"\nRefreshed {area_name} in {format_elapsed(perf_counter() - started)}")
    typer.echo(f"  areas : {len(refreshed_areas):,} ({refresh['new_areas']:,} new, {refresh['removed_areas']:,} no longer found)")
    typer.echo(f"  routes: {len(refreshed_routes):,} ({refresh['new_routes']:,} new, {refresh['removed_routes']:,} no longer found)")
    typer.echo(f"  photos: {len(new_photos):,} new" + (f", {downloaded:,} downloaded ({download_photos})" if downloaded else ""))
    stats = fetcher.stats
    for _, attribute, _ in STATS_LISTS:
        typer.echo(
            f"  {attribute:17}: +{stats[f'{attribute}_added']:,} / -{stats[f'{attribute}_removed']:,} rows; "
            f"{stats[f'{attribute}_lists_kept']:,} lists kept, {stats[f'{attribute}_lists_downloaded']:,} downloaded"
        )
    if stats["routes_without_prior_stats"]:
        typer.echo(f"  {stats['routes_without_prior_stats']:,} routes had no earlier stats (new, or earlier pull failed): downloaded in full")
    skipped = (output_dir / "skipped_requests.jsonl")
    if skipped.exists() and skipped.stat().st_size:
        typer.echo(f"  {len(skipped.read_text().splitlines())} skipped requests: see {skipped}")
    typer.echo(f"Manifest: {output_dir / 'manifest.json'}")
