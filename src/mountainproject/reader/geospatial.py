from __future__ import annotations

from collections.abc import Iterable
from typing import Any

import pandas as pd

from .hierarchy import routes_within_areas
from .loaders import LoadedExports


def route_points(
    loaded: LoadedExports,
    *,
    output_name: str | None = None,
    area_identifiers: str | Iterable[str] | None = None,
    include_descendants: bool = True,
) -> pd.DataFrame:
    if area_identifiers is None:
        routes = loaded.routes
        if output_name is not None and not routes.empty:
            routes = routes[routes["output_name"] == output_name].copy()
    else:
        routes = routes_within_areas(
            loaded,
            area_identifiers,
            output_name=output_name,
            include_descendants=include_descendants,
        )

    if routes.empty:
        return pd.DataFrame()

    columns = [
        "output_name",
        "route_id",
        "name",
        "url",
        "yds_grade",
        "route_type_raw",
        "stars_avg",
        "vote_count",
        "page_views_total",
        "latitude",
        "longitude",
        "breadcrumbs",
        "breadcrumb_urls",
    ]
    available_columns = [column for column in columns if column in routes.columns]
    points = routes[available_columns].copy()
    points["latitude"] = pd.to_numeric(points["latitude"], errors="coerce")
    points["longitude"] = pd.to_numeric(points["longitude"], errors="coerce")
    points = points.dropna(subset=["latitude", "longitude"])
    points = points[points["latitude"].between(-90, 90) & points["longitude"].between(-180, 180)]
    return points.reset_index(drop=True)


def area_points(
    loaded: LoadedExports,
    *,
    output_name: str | None = None,
) -> pd.DataFrame:
    areas = loaded.areas
    if output_name is not None and not areas.empty:
        areas = areas[areas["output_name"] == output_name].copy()
    if areas.empty:
        return pd.DataFrame()

    columns = [
        "output_name",
        "area_id",
        "name",
        "url",
        "latitude",
        "longitude",
        "route_count",
        "page_views_total",
        "breadcrumbs",
        "breadcrumb_urls",
    ]
    available_columns = [column for column in columns if column in areas.columns]
    points = areas[available_columns].copy()
    points["latitude"] = pd.to_numeric(points["latitude"], errors="coerce")
    points["longitude"] = pd.to_numeric(points["longitude"], errors="coerce")
    points = points.dropna(subset=["latitude", "longitude"])
    points = points[points["latitude"].between(-90, 90) & points["longitude"].between(-180, 180)]
    return points.reset_index(drop=True)


def grid_density(points: pd.DataFrame, *, latitude_decimals: int = 1, longitude_decimals: int = 1) -> pd.DataFrame:
    if points.empty:
        return pd.DataFrame()

    frame = points.copy()
    frame["grid_latitude"] = frame["latitude"].round(latitude_decimals)
    frame["grid_longitude"] = frame["longitude"].round(longitude_decimals)

    aggregations: dict[str, Any] = {
        "route_count": ("route_id", "count") if "route_id" in frame.columns else ("latitude", "count"),
        "latitude": ("latitude", "mean"),
        "longitude": ("longitude", "mean"),
    }
    if "page_views_total" in frame.columns:
        aggregations["page_views_total"] = ("page_views_total", "sum")
    if "stars_avg" in frame.columns:
        aggregations["stars_avg"] = ("stars_avg", "mean")

    grouped = (
        frame.groupby(["grid_latitude", "grid_longitude"], dropna=False)
        .agg(**aggregations)
        .reset_index()
        .sort_values("route_count", ascending=False)
        .reset_index(drop=True)
    )
    return grouped


def routes_geojson(
    routes: pd.DataFrame,
    *,
    property_columns: list[str] | None = None,
    limit: int | None = None,
) -> dict[str, Any]:
    if routes.empty:
        return {"type": "FeatureCollection", "features": []}

    points = routes.copy()
    points["latitude"] = pd.to_numeric(points["latitude"], errors="coerce")
    points["longitude"] = pd.to_numeric(points["longitude"], errors="coerce")
    points = points.dropna(subset=["latitude", "longitude"])
    if limit is not None:
        points = points.head(limit)

    default_property_columns = [
        "output_name",
        "route_id",
        "name",
        "url",
        "yds_grade",
        "route_type_raw",
        "stars_avg",
        "vote_count",
        "page_views_total",
    ]
    property_columns = property_columns or default_property_columns
    property_columns = [column for column in property_columns if column in points.columns]

    features = []
    for record in points.to_dict("records"):
        properties = {column: record.get(column) for column in property_columns}
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [float(record["longitude"]), float(record["latitude"])],
                },
                "properties": properties,
            }
        )

    return {"type": "FeatureCollection", "features": features}