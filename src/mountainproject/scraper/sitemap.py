"""Prototype: detect changed and new areas/routes from Mountain Project's sitemaps.

The site publishes ``sitemap.xml`` with one ``lastmod`` date per area and route URL. This module
snapshots those dates, compares them with when each record was last scraped locally, and reports
what is new or changed, overall, by region, or for one area. It only reads the sitemap files
(about 450 requests for a full snapshot); it never fetches route or area pages.

Caveats (see the README of this prototype in the session notes):

* ``lastmod`` has day granularity.
* Whether ``lastmod`` moves when only a tick/comment/star is added is checked separately.
* New URLs carry no hierarchy, so a new route cannot be attributed to a region from the sitemap.
* "Pulled at" is the date of the newest ``refresh-area`` export holding a record, else the
  *earliest* ``finished_at`` among the other exports, because later original pulls reuse (and so
  predate) records from earlier ones.
"""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import pandas as pd
import typer

from .client import MountainProjectClient

SITEMAP_INDEX_URL = "https://www.mountainproject.com/sitemap.xml"
DEFAULT_USER_AGENT = "mountainproject-personal-research/0.1 (low-volume sitemap diff)"
DEFAULT_DATA_DIR = Path("data/sitemap")
EXPORT_ROOT = Path("data/exports")

_URL_ENTRY = re.compile(r"<url>\s*<loc>([^<]+)</loc>\s*(?:<lastmod>([^<]+)</lastmod>)?")
_ID_IN_URL = re.compile(r"/(area|route)/(\d+)")
_CHILD_SITEMAP = re.compile(r"<loc>([^<]*sitemap-(?:areas|routes)-\d+\.xml)</loc>")

app = typer.Typer(
    no_args_is_help=True,
    help="Prototype: find new/changed areas and routes from the sitemaps (read-only).",
)


def parse_sitemap_entries(xml_text: str) -> list[dict[str, str | None]]:
    """Return ``kind``, ``id``, ``url`` and ``lastmod`` for each area/route URL in a sitemap file."""
    entries: list[dict[str, str | None]] = []
    for url, lastmod in _URL_ENTRY.findall(xml_text):
        match = _ID_IN_URL.search(url)
        if match:
            entries.append(
                {"kind": match.group(1), "id": match.group(2), "url": url, "lastmod": lastmod or None}
            )
    return entries


def fetch_snapshot(client: MountainProjectClient, *, echo=lambda _m: None) -> list[dict[str, str | None]]:
    """Fetch every area and route sitemap file listed in the sitemap index."""
    index = client.fetch_text(SITEMAP_INDEX_URL).text
    children = _CHILD_SITEMAP.findall(index)
    rows: list[dict[str, str | None]] = []
    for position, child_url in enumerate(children, start=1):
        rows.extend(parse_sitemap_entries(client.fetch_text(child_url).text))
        if position % 25 == 0 or position == len(children):
            echo(f"  {position}/{len(children)} sitemap files, {len(rows):,} URLs")
    return rows


def build_local_index(export_root: Path, index_path: Path) -> pd.DataFrame:
    """Index every locally scraped area/route with its region, ancestry and earliest pull time."""
    rows = []
    for manifest_path in export_root.glob("*/manifest.json"):
        manifest = json.loads(manifest_path.read_text())
        if manifest.get("finished_at"):
            rows.append((manifest_path.parent.name, manifest["finished_at"][:10], bool(manifest.get("refresh"))))
    pulls = pd.DataFrame(rows, columns=["export", "pulled_at", "is_refresh"])
    con = duckdb.connect()
    con.register("pulls", pulls)
    parts = []
    for kind, id_column, file_name in (("area", "area_id", "areas.jsonl"), ("route", "route_id", "routes.jsonl")):
        glob = (export_root / "*" / file_name).as_posix()
        parts.append(
            f"""
            SELECT '{kind}' AS kind, {id_column} AS id, any_value(url) AS url, any_value(name) AS name,
                   any_value(breadcrumbs) AS breadcrumbs, any_value(breadcrumb_urls) AS breadcrumb_urls,
                   coalesce(max(CASE WHEN pulls.is_refresh THEN pulls.pulled_at END), min(pulls.pulled_at)) AS pulled_at
            FROM read_json('{glob}', format='newline_delimited', filename=true,
                           columns={{'{id_column}': 'VARCHAR', 'url': 'VARCHAR', 'name': 'VARCHAR',
                                    'breadcrumbs': 'VARCHAR[]', 'breadcrumb_urls': 'VARCHAR[]'}}) AS r
            JOIN pulls ON pulls.export = regexp_extract(r.filename, 'exports/([^/]+)/', 1)
            GROUP BY 1, 2
            """
        )
    frame = con.execute(" UNION ALL ".join(parts)).df()
    con.close()
    frame["region"] = frame["breadcrumbs"].apply(
        lambda values: values[1] if values is not None and len(values) > 1 else None
    )
    frame = frame.drop(columns=["breadcrumbs"])
    index_path.parent.mkdir(parents=True, exist_ok=True)
    frame.to_pickle(index_path)  # local cache of our own output, rebuilt with --rebuild-index
    return frame


def load_local_index(export_root: Path, data_dir: Path, *, rebuild: bool) -> pd.DataFrame:
    """Load the cached local index, building it first when missing or ``rebuild`` is set."""
    index_path = data_dir / "local_index.pkl"
    if rebuild or not index_path.exists():
        typer.echo("Building local index from exports (first run takes a few minutes)...")
        return build_local_index(export_root, index_path)
    return pd.read_pickle(index_path)


def resolve_area(local: pd.DataFrame, text: str) -> pd.Series:
    """Find exactly one stored area by URL, id, exact name, then name prefix, then name substring."""
    areas = local[local["kind"] == "area"]
    names = areas["name"].str.lower()
    needle = text.lower().strip()
    hits = areas[(areas["url"] == text) | (areas["id"] == text) | (names == needle)]
    for matcher in (lambda: names.str.startswith(needle), lambda: names.str.contains(needle, regex=False)):
        if hits["url"].nunique() >= 1:
            break
        hits = areas[matcher()]
    hits = hits.drop_duplicates("url")
    if len(hits) != 1:
        options = "; ".join(f"{n} <{u}>" for n, u in zip(hits["name"].head(8), hits["url"].head(8)))
        raise typer.BadParameter(f"{len(hits)} areas matched {text!r}. Use the area URL. {options}")
    return hits.iloc[0]


def load_snapshot(data_dir: Path, snapshot: Path | None) -> tuple[pd.DataFrame, Path]:
    """Load the given (or newest) sitemap snapshot as a frame."""
    path = snapshot or max(data_dir.glob("sitemap_*.jsonl"), default=None)
    if path is None:
        raise typer.BadParameter("No snapshot found. Run `sitemap fetch` first.")
    return pd.read_json(path, lines=True, dtype=str), path


def compare(snapshot: pd.DataFrame, local: pd.DataFrame) -> pd.DataFrame:
    """Full outer join of sitemap vs local records with a ``status`` column."""
    merged = snapshot.merge(local, on=["kind", "id"], how="outer", suffixes=("", "_local"), indicator=True)
    status = pd.Series("unchanged", index=merged.index)
    status[merged["_merge"] == "left_only"] = "new"
    status[merged["_merge"] == "right_only"] = "removed"
    both = merged["_merge"] == "both"
    status[both & (merged["lastmod"].fillna("") > merged["pulled_at"].fillna(""))] = "changed"
    merged["status"] = status
    merged["url"] = merged["url"].fillna(merged["url_local"])
    return merged


@app.command("fetch")
def fetch_command(
    delay_seconds: float = typer.Option(1.0, min=0.0, help="Delay between requests. robots.txt asks for 60."),
    data_dir: Path = typer.Option(DEFAULT_DATA_DIR, help="Where snapshots are written."),
) -> None:
    """Download all area and route sitemap files into a dated snapshot (no page fetches)."""
    data_dir.mkdir(parents=True, exist_ok=True)
    client = MountainProjectClient(
        delay_seconds=delay_seconds,
        cache_dir=data_dir / ".cache",
        user_agent=DEFAULT_USER_AGENT,
        cache_mode="ephemeral",
        log=typer.echo,
    )
    rows = fetch_snapshot(client, echo=typer.echo)
    out = data_dir / f"sitemap_{datetime.now(timezone.utc):%Y-%m-%d}.jsonl"
    out.write_text("\n".join(json.dumps(row) for row in rows) + "\n")
    typer.echo(f"Wrote {len(rows):,} URLs to {out}")


@app.command("diff")
def diff_command(
    data_dir: Path = typer.Option(DEFAULT_DATA_DIR),
    export_root: Path = typer.Option(EXPORT_ROOT),
    snapshot: Path | None = typer.Option(None, help="Snapshot file; newest if omitted."),
    rebuild_index: bool = typer.Option(False, "--rebuild-index"),
    top: int = typer.Option(15, min=1, help="Regions to list."),
) -> None:
    """Summarise new/changed/removed areas and routes, and the changed counts by region."""
    snap, path = load_snapshot(data_dir, snapshot)
    result = compare(snap, load_local_index(export_root, data_dir, rebuild=rebuild_index))
    typer.echo(f"Snapshot: {path}  |  local pull dates: {result['pulled_at'].min()} .. {result['pulled_at'].max()}")
    summary = result.groupby(["kind", "status"]).size().unstack(fill_value=0)
    typer.echo(summary.to_string())
    changed = result[result["status"] == "changed"]
    typer.echo(f"\nChanged records by region (top {top}):")
    typer.echo(changed.groupby(["region", "kind"]).size().unstack(fill_value=0).assign(
        total=lambda f: f.sum(axis=1)).sort_values("total", ascending=False).head(top).to_string())
    months = changed["lastmod"].str[:7].value_counts().sort_index()
    typer.echo("\nChanged records by lastmod month:\n" + months.to_string())


@app.command("area")
def area_command(
    area: str = typer.Argument(..., help="Area URL, area_id, or exact area name."),
    data_dir: Path = typer.Option(DEFAULT_DATA_DIR),
    export_root: Path = typer.Option(EXPORT_ROOT),
    snapshot: Path | None = typer.Option(None),
    rebuild_index: bool = typer.Option(False, "--rebuild-index"),
    show: int = typer.Option(10, min=0, help="Most recently changed routes to list."),
) -> None:
    """Report what changed under one area since it was scraped (new routes cannot be attributed)."""
    local = load_local_index(export_root, data_dir, rebuild=rebuild_index)
    root = resolve_area(local, area)
    snap, path = load_snapshot(data_dir, snapshot)
    result = compare(snap, local)
    under = result[
        (result["url"] == root["url"])
        | result["breadcrumb_urls"].apply(lambda v: hasattr(v, "__len__") and root["url"] in list(v))
    ]
    typer.echo(f"{root['name']}  <{root['url']}>\nsnapshot {path.name}; scraped {root['pulled_at']}")
    typer.echo(under.groupby(["kind", "status"]).size().unstack(fill_value=0).to_string())
    changed = under[under["status"] == "changed"].sort_values("lastmod", ascending=False)
    if show and len(changed):
        typer.echo("\nMost recently changed:")
        for row in changed.head(show).itertuples():
            typer.echo(f"  {row.lastmod}  {row.kind:5} {row.name}  (scraped {row.pulled_at})")
    typer.echo(f"\nNew sitemap URLs with unknown parent (whole site): {int((result['status'] == 'new').sum()):,}")
