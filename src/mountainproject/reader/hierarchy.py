from __future__ import annotations

from collections.abc import Iterable

import pandas as pd

from .loaders import LoadedExports


def resolve_area(
    loaded: LoadedExports,
    area_identifier: str,
    *,
    output_name: str | None = None,
) -> pd.Series:
    areas = _select_areas(loaded, output_name=output_name)
    matches = _match_area_identifier(areas, area_identifier)
    if matches.empty:
        raise ValueError(f"No area matched {area_identifier!r}.")
    matches = matches.drop_duplicates(subset=["url"]).reset_index(drop=True)
    if len(matches) > 1:
        options = ", ".join(
            f"{row['name']} [{row['output_name']}] <{row['url']}>"
            for _, row in matches[["name", "output_name", "url"]].head(10).iterrows()
        )
        raise ValueError(
            f"Area identifier {area_identifier!r} matched multiple areas. "
            f"Use an exact URL or area_id instead. Matches: {options}"
        )
    return matches.iloc[0]


def find_areas(
    loaded: LoadedExports,
    text: str,
    *,
    output_name: str | None = None,
    limit: int = 25,
) -> pd.DataFrame:
    areas = _select_areas(loaded, output_name=output_name).copy()
    if areas.empty:
        return areas

    query = _normalize_lookup_value(text)
    names = areas["name"].fillna("").astype(str)
    urls = areas["url"].fillna("").astype(str)
    ids = areas["area_id"].fillna("").astype(str)

    name_contains = names.str.lower().str.contains(query, regex=False)
    url_contains = urls.str.lower().str.contains(query, regex=False)
    id_contains = ids.str.lower().str.contains(query, regex=False)
    matches = areas[name_contains | url_contains | id_contains].copy()
    if matches.empty:
        return matches

    matches.insert(
        0,
        "match_rank",
        (
            (names.str.lower() == query).astype(int) * 4
            + (ids.str.lower() == query).astype(int) * 3
            + (urls.str.lower() == query).astype(int) * 2
            + name_contains.astype(int)
        )[matches.index],
    )
    return (
        matches.sort_values(["match_rank", "name", "output_name"], ascending=[False, True, True])
        .head(limit)
        .reset_index(drop=True)
    )


def area_tree(
    loaded: LoadedExports,
    area_identifier: str,
    *,
    output_name: str | None = None,
    include_self: bool = True,
) -> pd.DataFrame:
    root = resolve_area(loaded, area_identifier, output_name=output_name)
    areas = _select_areas(loaded, output_name=output_name).copy()
    if areas.empty:
        return areas

    root_url = str(root["url"])
    descendant_mask = areas["url"].eq(root_url) | areas["breadcrumb_urls"].apply(
        lambda values: root_url in _as_list(values)
    )
    if not include_self:
        descendant_mask &= ~areas["url"].eq(root_url)

    tree = areas[descendant_mask].copy()
    if tree.empty:
        return tree

    tree.insert(0, "root_area_name", str(root["name"]))
    tree.insert(1, "root_area_url", root_url)
    tree.insert(2, "tree_depth", tree.apply(lambda row: _tree_depth(row, root_url), axis=1))
    tree.insert(3, "parent_url", tree["breadcrumb_urls"].apply(_last_or_none))
    tree.insert(4, "parent_name", tree["breadcrumbs"].apply(_last_or_none))
    return tree.sort_values(["tree_depth", "name", "output_name"]).reset_index(drop=True)


def descendant_areas(
    loaded: LoadedExports,
    area_identifier: str,
    *,
    output_name: str | None = None,
) -> pd.DataFrame:
    return area_tree(loaded, area_identifier, output_name=output_name, include_self=False)


def routes_within_areas(
    loaded: LoadedExports,
    area_identifiers: str | Iterable[str],
    *,
    output_name: str | None = None,
    include_descendants: bool = True,
) -> pd.DataFrame:
    routes = _select_routes(loaded, output_name=output_name).copy()
    if routes.empty:
        return routes

    if isinstance(area_identifiers, str):
        area_identifiers = [area_identifiers]

    selected_areas = [
        resolve_area(loaded, area_identifier, output_name=output_name)
        for area_identifier in area_identifiers
    ]
    selected_urls = {str(area["url"]) for area in selected_areas}

    if include_descendants:
        mask = routes["breadcrumb_urls"].apply(
            lambda values: bool(selected_urls.intersection(_as_list(values)))
        )
    else:
        mask = routes["breadcrumb_urls"].apply(
            lambda values: _last_or_none(_as_list(values)) in selected_urls
        )

    return routes[mask].sort_values(["output_name", "name", "route_id"]).reset_index(drop=True)


def _select_areas(loaded: LoadedExports, *, output_name: str | None) -> pd.DataFrame:
    areas = loaded.areas
    if output_name is not None and not areas.empty:
        areas = areas[areas["output_name"] == output_name].copy()
    return areas


def _select_routes(loaded: LoadedExports, *, output_name: str | None) -> pd.DataFrame:
    routes = loaded.routes
    if output_name is not None and not routes.empty:
        routes = routes[routes["output_name"] == output_name].copy()
    return routes


def _match_area_identifier(areas: pd.DataFrame, area_identifier: str) -> pd.DataFrame:
    area_identifier = str(area_identifier).strip()
    if not area_identifier:
        return areas.iloc[0:0].copy()

    normalized = _normalize_lookup_value(area_identifier)
    slug = _slugify(area_identifier)

    exact_url = areas[areas["url"].fillna("").astype(str).eq(area_identifier)].copy()
    if not exact_url.empty:
        return exact_url

    exact_area_id = areas[areas["area_id"].fillna("").astype(str).eq(area_identifier)].copy()
    if not exact_area_id.empty:
        return exact_area_id

    output_name_matches = areas[
        areas["output_name"].fillna("").astype(str).map(_slugify).eq(slug)
        & areas["url"].fillna("").astype(str).map(_url_slug).eq(slug)
    ].copy()
    if not output_name_matches.empty:
        return output_name_matches

    exact_name = areas[
        areas["name"].fillna("").astype(str).map(_normalize_lookup_value).eq(normalized)
    ].copy()
    if not exact_name.empty:
        return exact_name

    slug_matches = areas[
        areas["url"].fillna("").astype(str).map(_url_slug).eq(slug)
    ].copy()
    if not slug_matches.empty:
        return slug_matches

    prefix_name = areas[
        areas["name"].fillna("").astype(str).map(_normalize_lookup_value).str.startswith(normalized)
    ].copy()
    return prefix_name


def _normalize_lookup_value(value: str) -> str:
    return " ".join(str(value).strip().lower().split())


def _slugify(value: str) -> str:
    return "-".join(_normalize_lookup_value(value).split())


def _url_slug(url: str) -> str:
    parts = str(url).rstrip("/").split("/")
    return parts[-1].lower() if parts else ""


def _tree_depth(row: pd.Series, root_url: str) -> int:
    if str(row.get("url") or "") == root_url:
        return 0
    breadcrumb_urls = _as_list(row.get("breadcrumb_urls"))
    return len(breadcrumb_urls) - breadcrumb_urls.index(root_url)


def _last_or_none(values: list[str]) -> str | None:
    return values[-1] if values else None


def _as_list(value: object) -> list[str]:
    if isinstance(value, list):
        return [str(item) for item in value]
    if isinstance(value, tuple):
        return [str(item) for item in value]
    return []