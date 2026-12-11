# Mountain Project data format

Reference for anyone consuming this dataset from another site/service — what's in it, how it's
laid out on disk and in S3, and how to read it.

Source data is scraped from mountainproject.com. This describes the *output* shape, not the
scraper internals (see `src/mountainproject/scraper/` and `src/mountainproject/domain/models.py`
for that).

## Where it lives

- **Local**: `data/exports/<export_name>/` — one directory per scrape run, one run per US state,
  per continent (International), or per custom area (e.g. `holcomb_valley_pinnacles`).
- **S3**: `s3://mountainproject-data-<account_id>-us-east-2/mountainproject/raw/<export_name>/` —
  a copy of the local `data/exports/` tree, uploaded with `aws s3 sync`. No transformation,
  no lifecycle rules (Standard storage class — this is read frequently by a live site, not archival).
  As of 2026-12-08 the bucket matches the local tree by file name and size (864,234 files,
  35.5 GB). There is no automatic sync, so re-run `aws s3 sync` after any new scrape.

`<export_name>` examples: `california`, `colorado`, `europe`, `north_america`, `holcomb_valley_pinnacles`.
70 local export directories (all 50 states + a few named sub-regions + 8
international continent roots).

## Export directory layout

```text
<export_name>/
  manifest.json                    # run metadata + record counts (see below)
  areas.jsonl                      # one row per climbing area, consolidated
  routes.jsonl                     # one row per route, consolidated
  comments.jsonl                   # one row per comment, on areas or routes
  photos.jsonl                     # one row per photo, on areas or routes
  route_stats_summary.jsonl        # per-route counts of stars/ratings/todos/ticks
  route_stars.jsonl                # per-user star ratings (1-5) on a route
  route_suggested_ratings.jsonl    # per-user suggested YDS/other grades on a route
  route_todos.jsonl                # per-user "want to climb" entries on a route
  route_ticks.jsonl                # per-user completion logs ("ticks") on a route
  skipped_requests.jsonl           # requests that failed even after retries — audit trail, not data
  areas/<area_id>.json             # same content as one areas.jsonl row, one file per area
  routes/<route_id>.json           # same content as one routes.jsonl row, one file per route
  route_stats/<route_id>.json      # nested bundle: summary + stars + ratings + todos + ticks for one route
  structured/
    mountainproject.duckdb         # all 9 tables above, loaded into DuckDB
    parquet/*.parquet              # same tables as individual Parquet files
    manifest_snapshot.json         # copy of manifest.json at last structured-store sync
  images/photos/                   # downloaded image files, only if --download-images was used (usually empty)
```

**For serving from a website, use the JSONL tables or `structured/mountainproject.duckdb` —
not the per-record JSON files.** The per-record `areas/*.json` / `routes/*.json` /
`route_stats/*.json` files exist for the scraper's own incremental-resume and cross-run reuse
logic; they're the same data as the JSONL rows, just one-file-per-record. Nothing about them is
more current or more complete than the JSONL tables.

`manifest.json` tells you what a given export run actually did — useful for freshness checks:

```json
{
  "start_url": "https://www.mountainproject.com/area/105805238/holcomb-valley-pinnacles",
  "started_at": "2026-06-23T01:56:27.847329+00:00",
  "finished_at": "2026-06-23T01:58:16.977392+00:00",
  "full_depth": true,
  "fetch_comments": true,
  "fetch_route_stats": true,
  "auth_mode": "login",
  "counts": {"areas": 175, "routes": 637, "comments": 1026, "photos": 1776,
             "route_stats_routes": 637, "route_stars": 14118,
             "route_suggested_ratings": 4856, "route_todos": 31697, "route_ticks": 50341}
}
```

## Table schemas

All IDs are Mountain Project's own numeric IDs, serialized as strings in JSON (cast to `BIGINT`
in the DuckDB/Parquet tables). Every table below is one JSON object per line in its `.jsonl` file.

### `areas.jsonl` — climbing areas (hierarchical: state → region → crag → sub-wall)

| field | type | notes |
|---|---|---|
| `area_id` | string | MP's numeric ID |
| `url` | string | canonical MP area page |
| `name` | string | |
| `breadcrumbs` / `breadcrumb_urls` | list[string] | full ancestor chain, root first, e.g. `["All Locations", "California", ...]` — this **is** the hierarchy; there's no separate parent-pointer field |
| `description`, `getting_there` | string\|null | free text |
| `latitude`, `longitude` | float\|null | area centroid, not always present at every level |
| `elevation_ft`, `elevation_m` | int\|null | |
| `page_views_total`, `page_views_monthly` | int\|null | MP's own view counters |
| `shared_by`, `shared_date` | string\|null | who submitted the area page and when |
| `details_raw` | dict[string,string] | catch-all for any labeled fields MP shows that don't map to a dedicated column |
| `child_area_urls` | list[string] | direct children (sub-areas) — use to walk the tree down |
| `route_urls` | list[string] | routes directly on this area page (not routes in child areas) |
| `photo_count`, `route_count`, `comment_count` | int | denormalized counts, computed at export time |
| `comments_truncated` | bool | true if MP only exposed some comments unauthenticated |
| `remaining_comment_count` | int\|null | how many comments were left off when truncated |

There's no dedicated `areas.parent_area_id` — derive parent/child from `child_area_urls` (top-down)
or from the second-to-last entry in `breadcrumb_urls` (bottom-up). `reader/hierarchy.py::area_tree()`
already does this.

### `routes.jsonl` — individual climbs

| field | type | notes |
|---|---|---|
| `route_id`, `url`, `name` | | |
| `breadcrumbs` / `breadcrumb_urls` | list[string] | full ancestor chain down to the route itself |
| `grade_raw` | string | every grading system MP shows, e.g. `"5.10a YDS 6a French 18 Ewbanks VI+ UIAA 18 ZA E1 5a British"` |
| `yds_grade` | string | just the YDS portion parsed out, e.g. `"5.10a YDS"` — this is the one to sort/filter on |
| `route_type_raw` | string | e.g. `"Sport, Alpine"` |
| `type_tags` | list[string] | `route_type_raw` split into tags, e.g. `["Sport", "Alpine"]` |
| `length_ft`, `length_m`, `pitches` | int\|null | |
| `latitude`, `longitude` | float\|null | route-level coordinates |
| `stars_avg` | float\|null | MP's average star rating (0–4) |
| `vote_count` | int\|null | how many star votes underlie `stars_avg` |
| `fa` | string\|null | first-ascent credit, free text |
| `page_views_total`, `page_views_monthly` | int\|null | |
| `description`, `protection`, `location` | string\|null | free text |
| `details_raw` | dict | same catch-all pattern as areas |
| `photo_count`, `comment_count`, `comments_truncated`, `remaining_comment_count` | | same semantics as areas |

### `comments.jsonl` — comments on areas or routes (polymorphic parent)

| field | type | notes |
|---|---|---|
| `comment_id` | string\|null | can be null for some legacy/anonymous comments — dedup key falls back to `comment_url` or `body` in that case |
| `parent_type` | string | `"area"` or `"route"` |
| `parent_id` | string | join key back to `areas.area_id` or `routes.route_id` depending on `parent_type` |
| `parent_url` | string | |
| `author_name`, `author_url`, `author_meta` | string\|null | `author_meta` is free text like a hometown |
| `body` | string\|null | |
| `posted_at` | string\|null | free-text date as MP renders it (not ISO — parse before sorting) |
| `comment_url` | string | anchors to `#Comment-<id>` on the parent page |
| `beta_count` | int\|null | "this comment was helpful" style counter |

### `photos.jsonl` — photos on areas or routes (polymorphic parent, same pattern as comments)

| field | type | notes |
|---|---|---|
| `photo_id`, `parent_type`, `parent_id`, `parent_url` | | same polymorphic pattern as comments |
| `photo_page_url` | string | MP's own photo detail page |
| `title` | string\|null | |
| `thumbnail_url` | string\|null | small MP-hosted JPEG, generally present |
| `image_url` | string\|null | full-res, **only populated if the scrape used `--resolve-photo-pages`** — mostly null in this dataset |
| `local_path` | string\|null | path to a downloaded copy, **only populated if `--download-images` was used** — null in this dataset; `images/photos/` is essentially empty |

For serving images on a website: use `thumbnail_url` (hotlinked to MP's CDN) — the local/full-res
paths were not populated for this dataset.

### Route stats (per-user activity — these are the biggest tables by far)

All four share the shape `{route_id, route_url, <id>, user_id, user_name, ...fields, created_at, updated_at}`.
`user_id`/`user_name` can be null (anonymous or deleted-user entries). Timestamps are ISO 8601 UTC.

- **`route_stars.jsonl`** — one row per user star vote. `score` is 1–5. Aggregate these yourself if
  you want per-route average — `routes.stars_avg`/`vote_count` is MP's own precomputed aggregate
  and should already match.
- **`route_suggested_ratings.jsonl`** — one row per user-suggested grade. `all_ratings` is a list
  (rarely more than one entry); `suggested_grade` is the primary one. `rock_rating` etc. are MP's
  internal numeric grade encodings (e.g. `3200` for `5.10c`) — treat as opaque unless you've reverse
  engineered MP's scale; `suggested_grade` is the human-readable one to use.
- **`route_todos.jsonl`** — one row per user who added the route to their to-do list.
  `is_in_partner_finder` flags whether they're also looking for partners on it.
- **`route_ticks.jsonl`** — one row per completion log. `date` is free-text (`"Jun 21, 2026, 12:00 am"`),
  `style`/`lead_style` are MP's climbing-style vocabulary (`Lead`, `TR`, `Redpoint`, etc.), `text` is
  the tick's own rendered summary line, `comment` is separate free-text the user added. This is the
  largest table in the dataset by row count (50k+ rows for a 637-route export).
- **`route_stats_summary.jsonl`** — one row per route with just the four counts
  (`stars_count`, `suggested_ratings_count`, `todos_count`, `ticks_count`) — use this instead of
  `COUNT(*) GROUP BY route_id` over the detail tables when you just need the counts.

### `route_stats/<route_id>.json` — nested bundle form

Same four tables plus the summary, but nested under one route instead of flattened — this is what
`route_stats_summary.jsonl` + filtering the four detail tables by `route_id` gives you anyway. Only
useful if you're pulling stats for one specific route and want a single file read instead of four
table scans.

## Joins / relationships

```
areas.area_id            ──┐
                            ├─< comments.parent_id  (where parent_type = "area")
                            ├─< photos.parent_id     (where parent_type = "area")
                            └─< areas.child_area_urls / breadcrumb_urls  (hierarchy, via URL not ID)

routes.route_id           ──┐
                             ├─< comments.parent_id  (where parent_type = "route")
                             ├─< photos.parent_id     (where parent_type = "route")
                             ├─< route_stats_summary.route_id
                             ├─< route_stars.route_id
                             ├─< route_suggested_ratings.route_id
                             ├─< route_todos.route_id
                             └─< route_ticks.route_id

areas.route_urls (list)   ──> routes.url   (which routes live directly on this area page)
```

Area↔area hierarchy is **URL-based, not ID-based** — join on `breadcrumb_urls` / `child_area_urls`
matching `areas.url`, not a numeric parent-id column. `reader/hierarchy.py` already implements
`area_tree()` / `resolve_area()` for this if you're working in Python; port that join logic if
you're doing it in another language.

## Multi-export concerns for a website backend

- **IDs are globally unique across exports** (they're Mountain Project's own IDs), but the **same
  area/route can appear in more than one export** — e.g. a California sub-region export and the
  `california` state export both contain overlapping areas, and `north_america` (an International
  continent root) overlaps with individual US state exports for anything reachable from both roots.
  **Dedup on `area_id`/`route_id` when merging multiple exports**, don't just concatenate.
- There's no single "world" table — the closest thing is unioning `areas.jsonl`/`routes.jsonl`
  across every export directory (which is what `reader/loaders.py::load_exports(select_all=True)`
  does), then deduping.
- `reader/loaders.py::load_exports()` adds an `output_name` column when loading multiple exports —
  keep that if you need provenance (which scrape run last touched a record), drop it after dedup if
  you don't.
- **Which copy wins.** `load_exports(..., dedupe=True)` keeps one copy of each record, and all the
  rows of one parent (a route's ticks, an area's photos) come from the same export. Priority: a
  `refresh-area` export (its manifest has a `refresh` section; newest first) beats every original
  pull; among original pulls a state or sub-region export beats a continent root, then export name.
  `tables=("areas", "routes")` loads only those tables, which avoids reading the large stats files.

## Reading it

**Python (already built)**:

```python
from mountainproject.reader.loaders import load_exports
loaded = load_exports(select_all=True, open_duckdb=False)  # unions every export's JSONL tables
loaded.areas       # pandas DataFrame, all areas across all exports (has output_name, not deduped)
loaded.routes
loaded.route_ticks
loaded.close()
```

For a single export, `open_duckdb=True` (default) also gives you `loaded.duckdb_connection` against
that export's `structured/mountainproject.duckdb`.

**DuckDB directly, any language with a DuckDB client / CLI**:

```sql
-- against one export's structured/mountainproject.duckdb
SELECT * FROM routes WHERE yds_grade LIKE '5.10%' ORDER BY page_views_total DESC LIMIT 20;

-- or query JSONL files directly, no DuckDB file needed, across exports via glob:
SELECT area_id, name, url
FROM read_json_auto('data/exports/*/areas.jsonl', format='newline_delimited', union_by_name=true);
```

Note: `structured/mountainproject.duckdb` and `structured/parquet/*.parquet` are built **per
export directory** — there's no pre-built cross-export DuckDB file. If a website backend wants one
DuckDB/Parquet dataset spanning everything, that needs to be built (union + dedup across exports),
it doesn't exist yet either locally or in S3.

**Straight from S3** (any language, no DuckDB): the JSONL files are plain newline-delimited JSON —
`aws s3 cp` or a direct HTTPS GET (once/if the bucket or specific prefixes are made readable to the
site) and parse line by line. DuckDB itself can also query `s3://` paths directly via its `httpfs`
extension if you'd rather push the aggregation to DuckDB instead of the app.

## Known gaps / caveats when serving this

- **Comments are frequently partial.** Unauthenticated MP truncates comment threads; check
  `comments_truncated` / `remaining_comment_count` on the parent area/route row before presenting a
  comment count as complete.
- **Photo full-res URLs are mostly unresolved** — only `thumbnail_url` is populated for this dataset;
  don't assume `image_url` exists.
- **`route_ticks.date` and `comments.posted_at` are free-text, not ISO** — parse before sorting or
  filtering by date range. `created_at`/`updated_at` on the stats tables ARE proper ISO 8601 UTC.
- **No `updated_at`/freshness field per area or route row** — the only freshness signal is the
  export's own `manifest.json.finished_at`. A re-scrape of one area is a `refresh-area` export
  (`data/exports/<area>_refresh_<YYYYMMDD>`); `load_exports(dedupe=True)` and the climbing index
  export prefer those over older pulls. Original pulls reuse earlier records, so their
  `finished_at` is not when a record was scraped.
