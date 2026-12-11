from __future__ import annotations

import json
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb
import pandas as pd

from ..storage.catalog import export_priority_key


TABLE_FILES = {
    "areas": "areas.jsonl",
    "routes": "routes.jsonl",
    "comments": "comments.jsonl",
    "photos": "photos.jsonl",
    "route_stats_summary": "route_stats_summary.jsonl",
    "route_stars": "route_stars.jsonl",
    "route_suggested_ratings": "route_suggested_ratings.jsonl",
    "route_todos": "route_todos.jsonl",
    "route_ticks": "route_ticks.jsonl",
}


@dataclass(slots=True)
class LoadedExports:
    project_root: Path
    data_root: Path
    export_root: Path
    output_dirs: dict[str, Path]
    manifests: dict[str, dict[str, Any]]
    areas: pd.DataFrame
    routes: pd.DataFrame
    comments: pd.DataFrame
    photos: pd.DataFrame
    route_stats_summary: pd.DataFrame
    route_stars: pd.DataFrame
    route_suggested_ratings: pd.DataFrame
    route_todos: pd.DataFrame
    route_ticks: pd.DataFrame
    duckdb_connection: duckdb.DuckDBPyConnection | None = None
    duckdb_path: Path | None = None

    @property
    def selected_outputs(self) -> list[str]:
        return list(self.output_dirs)

    @property
    def output_dir(self) -> Path | None:
        return next(iter(self.output_dirs.values())) if len(self.output_dirs) == 1 else None

    def table(self, name: str) -> pd.DataFrame:
        return getattr(self, name)

    def close(self) -> None:
        if self.duckdb_connection is not None:
            self.duckdb_connection.close()
            self.duckdb_connection = None


def resolve_project_root(cwd: Path | None = None) -> Path:
    cwd = (cwd or Path.cwd()).resolve()
    return cwd if (cwd / "src").exists() else cwd.parent


def resolve_data_root(project_root: Path | None = None) -> Path:
    return (project_root or resolve_project_root()) / "data"


def resolve_export_root(project_root: Path | None = None, export_root: Path | None = None) -> Path:
    if export_root is not None:
        return export_root.resolve()
    return resolve_data_root(project_root) / "exports"


def discover_export_dirs(
    export_root: Path | None = None,
    *,
    project_root: Path | None = None,
) -> dict[str, Path]:
    root = resolve_export_root(project_root, export_root)
    available_outputs: dict[str, Path] = {}
    if not root.exists():
        return available_outputs

    for manifest_path in root.glob("*/manifest.json"):
        output_dir = manifest_path.parent
        available_outputs[output_dir.name] = output_dir
    for routes_path in root.glob("*/routes.jsonl"):
        output_dir = routes_path.parent
        available_outputs.setdefault(output_dir.name, output_dir)
    return dict(sorted(available_outputs.items()))


def read_jsonl(path: Path | None) -> pd.DataFrame:
    if path is None or not path.exists() or path.stat().st_size == 0:
        return pd.DataFrame()
    return pd.read_json(path, lines=True)


def read_jsonl_many(output_dirs: dict[str, Path], file_name: str) -> pd.DataFrame:
    frames: list[pd.DataFrame] = []
    for output_name, output_dir in output_dirs.items():
        frame = read_jsonl(output_dir / file_name)
        if frame.empty:
            continue
        frame = frame.copy()
        frame.insert(0, "output_name", output_name)
        frames.append(frame)
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True, sort=False)


def export_ranks(manifests: dict[str, dict[str, Any]]) -> dict[str, int]:
    """Rank exports by priority (0 wins) using :func:`export_priority_key`."""
    ordered = sorted(manifests, key=lambda name: export_priority_key(name, manifests[name]))
    return {name: position for position, name in enumerate(ordered)}


def prefer_best_export(
    frame: pd.DataFrame,
    parent_columns: list[str],
    ranks: dict[str, int],
) -> pd.DataFrame:
    """Keep, for each parent (e.g. ``route_id``), only the rows from its highest-priority export.

    Whole parents come from one export, so a route's ticks never mix an old pull with a refresh.
    """
    if frame.empty or "output_name" not in frame.columns:
        return frame
    rank = frame["output_name"].map(ranks).fillna(len(ranks))
    best = rank.groupby([frame[column] for column in parent_columns]).transform("min")
    return frame[rank == best].reset_index(drop=True)


def _winner_map(parents: pd.DataFrame, id_column: str) -> dict[str, str]:
    if parents.empty or "output_name" not in parents.columns:
        return {}
    return dict(zip(parents[id_column].astype(str), parents["output_name"], strict=True))


def _prefer_parent_export(
    frame: pd.DataFrame,
    parent_columns: list[str],
    winners: dict[str, dict[str, str]],
    ranks: dict[str, int],
    *,
    parent_type: str | None = None,
) -> pd.DataFrame:
    """Keep child rows from the export that won the *parent* record, not merely the best one with rows.

    Otherwise a refresh in which an area lost all its photos would lose to an old export that still
    lists them. Parents with no winner (parent table not loaded) fall back to the best export with rows.
    """
    if frame.empty or "output_name" not in frame.columns:
        return frame
    kinds = frame[parent_columns[0]] if parent_type is None else pd.Series(parent_type, index=frame.index)
    ids = frame[parent_columns[-1]].astype(str)
    winner = pd.Series(
        [winners.get(kind, {}).get(pid) for kind, pid in zip(kinds, ids, strict=True)], index=frame.index
    )
    keep_winner = winner.notna() & (frame["output_name"] == winner)
    unresolved = winner.isna()
    fallback = prefer_best_export(frame[unresolved], parent_columns, ranks)
    return pd.concat([frame[keep_winner], fallback]).sort_index().reset_index(drop=True)


def unique_row_count(frame: pd.DataFrame, columns: list[str]) -> int:
    if frame.empty:
        return 0
    available_columns = [column for column in columns if column in frame.columns]
    if not available_columns:
        return int(len(frame))
    return int(frame[available_columns].drop_duplicates().shape[0])


def load_manifests(output_dirs: dict[str, Path]) -> dict[str, dict[str, Any]]:
    manifests: dict[str, dict[str, Any]] = {}
    for name, output_dir in output_dirs.items():
        manifest_path = output_dir / "manifest.json"
        manifests[name] = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    return manifests


def select_output_dirs(
    *,
    output_names: list[str] | None = None,
    prefer_names: list[str] | None = None,
    select_all: bool = False,
    export_root: Path | None = None,
    project_root: Path | None = None,
) -> dict[str, Path]:
    available_outputs = discover_export_dirs(export_root, project_root=project_root)
    if output_names:
        selected_names = [name for name in output_names if name in available_outputs]
    elif select_all:
        selected_names = list(available_outputs)
    else:
        prefer_names = prefer_names or []
        preferred_name = next((name for name in prefer_names if name in available_outputs), None)
        fallback_name = next(iter(available_outputs), None)
        selected_names = [preferred_name or fallback_name] if (preferred_name or fallback_name) else []
    return {name: available_outputs[name] for name in selected_names if name in available_outputs}


def load_exports(
    *,
    output_names: list[str] | None = None,
    prefer_names: list[str] | None = None,
    select_all: bool = False,
    export_root: Path | None = None,
    project_root: Path | None = None,
    open_duckdb: bool = True,
    tables: Iterable[str] | None = None,
    dedupe: bool = False,
) -> LoadedExports:
    project_root = resolve_project_root(project_root)
    data_root = resolve_data_root(project_root)
    export_root = resolve_export_root(project_root, export_root)
    output_dirs = select_output_dirs(
        output_names=output_names,
        prefer_names=prefer_names,
        select_all=select_all,
        export_root=export_root,
        project_root=project_root,
    )
    manifests = load_manifests(output_dirs)

    wanted = set(TABLE_FILES) if tables is None else set(tables)
    unknown = wanted - set(TABLE_FILES)
    if unknown:
        raise ValueError(f"Unknown tables: {sorted(unknown)}")
    frames = {
        name: read_jsonl_many(output_dirs, file_name) if name in wanted else pd.DataFrame()
        for name, file_name in TABLE_FILES.items()
    }
    for name in ("areas", "routes"):
        frame = frames[name]
        if not frame.empty and "url" in frame.columns:
            # Drop "Fixed Hardware" sub-pages that older scrapes stored as if they were areas/routes.
            frames[name] = frame[~frame["url"].fillna("").str.contains("/hardware/", regex=False)].reset_index(drop=True)
    if dedupe:
        ranks = export_ranks(manifests)
        parents = {
            "areas": ["area_id"],
            "routes": ["route_id"],
            "comments": ["parent_type", "parent_id"],
            "photos": ["parent_type", "parent_id"],
        }
        for name in ("areas", "routes"):
            frames[name] = prefer_best_export(frames[name], parents[name], ranks)
        winners = {
            "area": _winner_map(frames["areas"], "area_id"),
            "route": _winner_map(frames["routes"], "route_id"),
        }
        for name in frames:
            if name in ("areas", "routes"):
                continue
            frame = frames[name]
            if name in ("comments", "photos"):
                frames[name] = _prefer_parent_export(frame, ["parent_type", "parent_id"], winners, ranks)
            else:
                frames[name] = _prefer_parent_export(frame, ["route_id"], winners, ranks, parent_type="route")
    areas, routes, comments, photos = (frames[n] for n in ("areas", "routes", "comments", "photos"))
    route_stats_summary, route_stars = frames["route_stats_summary"], frames["route_stars"]
    route_suggested_ratings, route_todos, route_ticks = (
        frames["route_suggested_ratings"],
        frames["route_todos"],
        frames["route_ticks"],
    )

    single_output_dir = next(iter(output_dirs.values())) if len(output_dirs) == 1 else None
    duckdb_path = single_output_dir / "structured" / "mountainproject.duckdb" if single_output_dir else None
    duckdb_connection = (
        duckdb.connect(str(duckdb_path), read_only=True)
        if open_duckdb and duckdb_path is not None and duckdb_path.exists()
        else None
    )

    return LoadedExports(
        project_root=project_root,
        data_root=data_root,
        export_root=export_root,
        output_dirs=output_dirs,
        manifests=manifests,
        areas=areas,
        routes=routes,
        comments=comments,
        photos=photos,
        route_stats_summary=route_stats_summary,
        route_stars=route_stars,
        route_suggested_ratings=route_suggested_ratings,
        route_todos=route_todos,
        route_ticks=route_ticks,
        duckdb_connection=duckdb_connection,
        duckdb_path=duckdb_path,
    )
