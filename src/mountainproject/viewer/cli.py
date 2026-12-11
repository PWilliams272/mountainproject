from __future__ import annotations

import html
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import folium
import pandas as pd
import typer
from folium.plugins import HeatMap, MarkerCluster

from ..reader.geospatial import grid_density, route_points
from ..reader.hierarchy import area_tree, resolve_area
from ..reader.loaders import load_exports

DEFAULT_AREA_NAME = "Holcomb Valley Pinnacles"
DEFAULT_OUTPUT_FILE = Path("data/maps/route_map.html")

app = typer.Typer(
    no_args_is_help=True,
    help="Build and serve an interactive folium route map from Mountain Project exports.",
)


@app.command("build")
def build_map(
    area: str = typer.Option(
        DEFAULT_AREA_NAME,
        "--area",
        help="Area name, URL, or area_id to focus on. Defaults to Holcomb Valley Pinnacles.",
    ),
    output_name: str | None = typer.Option(
        None,
        "--output-name",
        help="Optional export/output name filter, for example 'california' or 'holcomb_valley_pinnacles'.",
    ),
    output_file: Path = typer.Option(
        DEFAULT_OUTPUT_FILE,
        "--output-file",
        help="HTML file to write.",
    ),
    route_marker_limit: int = typer.Option(
        5000,
        min=100,
        help="Maximum number of route markers to place in the cluster layer.",
    ),
    area_marker_limit: int = typer.Option(
        2000,
        min=50,
        help="Maximum number of area markers to place in the area layer.",
    ),
    density_decimals: int = typer.Option(
        1,
        min=0,
        max=4,
        help="Grid precision for density and heat layers. Lower values are coarser and lighter.",
    ),
) -> None:
    output_file = output_file.resolve()
    output_file.parent.mkdir(parents=True, exist_ok=True)

    route_frame, area_frame, resolved_area = _load_map_frames(
        area=area,
        output_name=output_name,
    )
    map_object = _build_map(
        route_frame=route_frame,
        area_frame=area_frame,
        resolved_area=resolved_area,
        route_marker_limit=route_marker_limit,
        area_marker_limit=area_marker_limit,
        density_decimals=density_decimals,
    )
    map_object.save(str(output_file))

    typer.echo(f"Map written to {output_file}")
    typer.echo(f"Focused area: {resolved_area['name']} ({resolved_area['url']})")
    typer.echo(f"Route points available: {len(route_frame):,}")


@app.command("serve")
def serve_map(
    area: str = typer.Option(
        DEFAULT_AREA_NAME,
        "--area",
        help="Area name, URL, or area_id to focus on. Defaults to Holcomb Valley Pinnacles.",
    ),
    output_name: str | None = typer.Option(
        None,
        "--output-name",
        help="Optional export/output name filter, for example 'california' or 'holcomb_valley_pinnacles'.",
    ),
    output_file: Path = typer.Option(
        DEFAULT_OUTPUT_FILE,
        "--output-file",
        help="HTML file to write before serving.",
    ),
    route_marker_limit: int = typer.Option(
        5000,
        min=100,
        help="Maximum number of route markers to place in the cluster layer.",
    ),
    area_marker_limit: int = typer.Option(
        2000,
        min=50,
        help="Maximum number of area markers to place in the area layer.",
    ),
    density_decimals: int = typer.Option(
        1,
        min=0,
        max=4,
        help="Grid precision for density and heat layers. Lower values are coarser and lighter.",
    ),
    host: str = typer.Option("127.0.0.1", "--host", help="Host interface to bind."),
    port: int = typer.Option(8000, "--port", min=1, max=65535, help="Port to serve on."),
    open_browser: bool = typer.Option(True, "--open-browser/--no-open-browser", help="Open the map in your browser after the server starts."),
) -> None:
    build_map(
        area=area,
        output_name=output_name,
        output_file=output_file,
        route_marker_limit=route_marker_limit,
        area_marker_limit=area_marker_limit,
        density_decimals=density_decimals,
    )

    output_file = output_file.resolve()
    handler = partial(SimpleHTTPRequestHandler, directory=str(output_file.parent))
    server = ThreadingHTTPServer((host, port), handler)
    url = f"http://{host}:{port}/{output_file.name}"
    typer.echo(f"Serving {output_file} at {url}")
    typer.echo("Press Ctrl-C to stop.")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        typer.echo("Stopping server.")
    finally:
        server.server_close()


def main() -> None:
    app()


def _load_map_frames(*, area: str, output_name: str | None) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series]:
    loaded = load_exports(
        select_all=True, open_duckdb=False, tables=("areas", "routes"), dedupe=True
    )
    try:
        resolved_area = resolve_area(loaded, area, output_name=output_name)
        resolved_area_url = str(resolved_area["url"])
        route_frame = route_points(
            loaded,
            output_name=output_name,
            area_identifiers=resolved_area_url,
            include_descendants=True,
        ).copy()
        area_frame = area_tree(
            loaded,
            resolved_area_url,
            output_name=output_name,
            include_self=True,
        ).copy()
    finally:
        loaded.close()

    if route_frame.empty:
        raise typer.BadParameter(
            f"No route points were found for area {resolved_area['name']!r}."
        )

    area_frame = _prepare_area_points(area_frame)
    return route_frame, area_frame, resolved_area


def _build_map(
    *,
    route_frame: pd.DataFrame,
    area_frame: pd.DataFrame,
    resolved_area: pd.Series,
    route_marker_limit: int,
    area_marker_limit: int,
    density_decimals: int,
) -> folium.Map:
    density_frame = grid_density(
        route_frame,
        latitude_decimals=density_decimals,
        longitude_decimals=density_decimals,
    )
    route_cluster_frame = _sample_frame(route_frame, route_marker_limit, seed=7)
    area_cluster_frame = _sample_frame(area_frame, area_marker_limit, seed=11)

    center_lat = float(route_frame["latitude"].median())
    center_lon = float(route_frame["longitude"].median())
    map_object = folium.Map(
        location=[center_lat, center_lon],
        zoom_start=11,
        tiles=None,
        control_scale=True,
        prefer_canvas=True,
    )

    folium.TileLayer("OpenStreetMap", name="OpenStreetMap", control=True).add_to(map_object)
    folium.TileLayer("CartoDB positron", name="CartoDB Positron", control=True).add_to(map_object)
    folium.TileLayer("CartoDB dark_matter", name="CartoDB Dark Matter", control=True).add_to(map_object)
    folium.TileLayer("OpenTopoMap", name="OpenTopoMap", control=True).add_to(map_object)

    route_cluster_group = folium.FeatureGroup(name="Route Clusters", show=True)
    route_cluster = MarkerCluster(disableClusteringAtZoom=14).add_to(route_cluster_group)
    for record in route_cluster_frame.to_dict("records"):
        folium.CircleMarker(
            location=[record["latitude"], record["longitude"]],
            radius=3,
            weight=1,
            color="#e85d04",
            fill=True,
            fill_opacity=0.75,
            popup=_route_popup_html(record),
            tooltip=record.get("name") or "Route",
        ).add_to(route_cluster)
    route_cluster_group.add_to(map_object)

    area_group = folium.FeatureGroup(name="Area Markers", show=False)
    area_cluster = MarkerCluster(disableClusteringAtZoom=12).add_to(area_group)
    for record in area_cluster_frame.to_dict("records"):
        folium.CircleMarker(
            location=[record["latitude"], record["longitude"]],
            radius=4,
            weight=1,
            color="#2a9d8f",
            fill=True,
            fill_opacity=0.6,
            popup=_area_popup_html(record),
            tooltip=record.get("name") or "Area",
        ).add_to(area_cluster)
    area_group.add_to(map_object)

    density_group = folium.FeatureGroup(name="Density Bubbles", show=True)
    for record in density_frame.to_dict("records"):
        folium.CircleMarker(
            location=[record["latitude"], record["longitude"]],
            radius=_density_radius(int(record["route_count"])),
            weight=1,
            color="#264653",
            fill=True,
            fill_color="#2a9d8f",
            fill_opacity=0.25,
            popup=(
                f"Approx routes in cell: {int(record['route_count']):,}<br>"
                f"Summed page views: {int(record.get('page_views_total') or 0):,}"
            ),
        ).add_to(density_group)
    density_group.add_to(map_object)

    heat_group = folium.FeatureGroup(name="Heat Map", show=False)
    heat_rows = [
        [record["latitude"], record["longitude"], float(record["route_count"])]
        for record in density_frame.to_dict("records")
    ]
    if heat_rows:
        HeatMap(heat_rows, radius=18, blur=14, min_opacity=0.25).add_to(heat_group)
    heat_group.add_to(map_object)

    folium.LayerControl(collapsed=False).add_to(map_object)
    map_object.fit_bounds(_map_bounds(route_frame))
    _add_summary_badge(
        map_object,
        resolved_area=resolved_area,
        route_count=len(route_frame),
        route_cluster_count=len(route_cluster_frame),
        density_cell_count=len(density_frame),
    )
    return map_object


def _prepare_area_points(area_frame: pd.DataFrame) -> pd.DataFrame:
    if area_frame.empty:
        return area_frame
    frame = area_frame.copy()
    frame["latitude"] = pd.to_numeric(frame["latitude"], errors="coerce")
    frame["longitude"] = pd.to_numeric(frame["longitude"], errors="coerce")
    frame = frame.dropna(subset=["latitude", "longitude"])
    return frame.reset_index(drop=True)


def _sample_frame(frame: pd.DataFrame, limit: int, *, seed: int) -> pd.DataFrame:
    if frame.empty or len(frame) <= limit:
        return frame.reset_index(drop=True)
    return frame.sample(n=limit, random_state=seed).reset_index(drop=True)


def _density_radius(route_count: int) -> float:
    if route_count <= 1:
        return 3.0
    if route_count <= 5:
        return 5.0
    if route_count <= 20:
        return 7.0
    if route_count <= 100:
        return 10.0
    return 14.0


def _map_bounds(route_frame: pd.DataFrame) -> list[list[float]]:
    return [
        [float(route_frame["latitude"].min()), float(route_frame["longitude"].min())],
        [float(route_frame["latitude"].max()), float(route_frame["longitude"].max())],
    ]


def _route_popup_html(record: dict[str, object]) -> str:
    name = html.escape(str(record.get("name") or "Route"))
    grade = html.escape(str(record.get("yds_grade") or ""))
    route_type = html.escape(str(record.get("route_type_raw") or ""))
    views = int(record.get("page_views_total") or 0)
    url = html.escape(str(record.get("url") or ""))
    return (
        f"<strong>{name}</strong><br>"
        f"{grade} | {route_type}<br>"
        f"Views: {views:,}<br>"
        f"<a href=\"{url}\" target=\"_blank\">Open route page</a>"
    )


def _area_popup_html(record: dict[str, object]) -> str:
    name = html.escape(str(record.get("name") or "Area"))
    route_count = int(record.get("route_count") or 0)
    url = html.escape(str(record.get("url") or ""))
    return (
        f"<strong>{name}</strong><br>"
        f"Routes in area record: {route_count:,}<br>"
        f"<a href=\"{url}\" target=\"_blank\">Open area page</a>"
    )


def _add_summary_badge(
    map_object: folium.Map,
    *,
    resolved_area: pd.Series,
    route_count: int,
    route_cluster_count: int,
    density_cell_count: int,
) -> None:
    name = html.escape(str(resolved_area.get("name") or "Map"))
    url = html.escape(str(resolved_area.get("url") or ""))
    summary_html = f"""
    <div style=\"position: fixed; top: 12px; left: 12px; z-index: 9999; background: rgba(255,255,255,0.92); padding: 12px 14px; border: 1px solid #d0d7de; border-radius: 8px; font-family: sans-serif; font-size: 13px; max-width: 320px;\">
      <div style=\"font-weight: 700; margin-bottom: 6px;\">{name}</div>
      <div>Route points loaded: {route_count:,}</div>
      <div>Cluster markers shown: {route_cluster_count:,}</div>
      <div>Density cells: {density_cell_count:,}</div>
      <div style=\"margin-top: 6px;\"><a href=\"{url}\" target=\"_blank\">Open Mountain Project area</a></div>
    </div>
    """
    map_object.get_root().html.add_child(folium.Element(summary_html))