"""``mountainproject-pack``: build an offline crag pack for one area."""

from __future__ import annotations

import json
from pathlib import Path

import typer

app = typer.Typer(no_args_is_help=True, help="Build offline crag packs from Mountain Project exports.")


@app.command("build")
def build(
    areas: list[str] = typer.Argument(..., help="One or more areas (name, id or URL); each must resolve to exactly one."),
    name: str = typer.Option(None, "--name", help="Pack name (default: the area name, or joined names)."),
    profile: str = typer.Option("full", "--profile", help="full, or slim (topos + 2 photos per route, topo tiles only)."),
    output_dir: Path = typer.Option(None, "--output-dir", help="Default: data/packs/<slug>."),
    no_download: bool = typer.Option(False, "--no-download", help="Skip photo downloads."),
    no_tiles: bool = typer.Option(False, "--no-tiles", help="Skip the offline USGS map tiles."),
    no_trails: bool = typer.Option(False, "--no-trails", help="Skip OpenStreetMap trails and trailheads."),
    no_boundaries: bool = typer.Option(False, "--no-boundaries", help="Skip park, wilderness and restricted-land boundaries."),
    no_hires_terrain: bool = typer.Option(False, "--no-hires-terrain", help="Skip the 1-4 m USGS 3DEP terrain tiles for 3D (about 90 MB per large area)."),
    delay_seconds: float = typer.Option(0.2, "--delay-seconds", help="Pause between photo requests."),
) -> None:
    from .builder import build_pack

    if profile not in {"full", "slim"}:
        raise typer.BadParameter("profile must be full or slim")
    slug = "".join(c if c.isalnum() else "_" for c in (name or areas[0]).lower()).strip("_")
    target = output_dir or Path("data/packs") / slug
    summary = build_pack(areas, target, name=name, profile=profile, download=not no_download, delay=delay_seconds, tiles=not no_tiles, trails=not no_trails, boundaries=not no_boundaries, hires_terrain=not no_hires_terrain)
    typer.echo(json.dumps(summary, indent=2))
    typer.echo(f"Pack: {target}/index.html")


@app.command("add-extras")
def add_extras(pack_dir: Path = typer.Argument(..., help="An existing pack folder, e.g. data/packs/redrock.")) -> None:
    """Add land boundaries and meta.json to a pack built earlier, without rebuilding it."""
    from .builder import download_boundaries, write_pack_meta

    text = (pack_dir / "data.js").read_text(encoding="utf-8")
    data = json.loads(text[text.index("{") : text.rindex("};") + 1])
    stats = download_boundaries(data, pack_dir)
    if stats and "error" not in stats:
        data["hasBoundaries"] = True
        (pack_dir / "data.js").write_text("window.PACK = " + json.dumps(data, separators=(",", ":"), allow_nan=False) + ";\n", encoding="utf-8")
    write_pack_meta(pack_dir, data)
    typer.echo(json.dumps(stats))


enrich_app = typer.Typer(no_args_is_help=True, help="LLM style tags and wall summaries (Message Batches API).")
app.add_typer(enrich_app, name="enrich")


@enrich_app.command("plan")
def enrich_plan(
    areas: list[str] = typer.Argument(..., help="Areas to process (name, id or URL)."),
    model: str = typer.Option("claude-sonnet-5-6", "--model"),
    mode: str = typer.Option("tags", "--mode"),
) -> None:
    """Count walls, text and tokens. Calls nothing and costs nothing."""
    from .enrich import estimate, prepare

    _, requests = prepare(areas, model, mode)
    typer.echo(json.dumps(estimate(requests), indent=2))


@enrich_app.command("submit")
def enrich_submit(
    areas: list[str] = typer.Argument(...),
    name: str = typer.Option(..., "--name", help="Run name; results go to data/enrich/<name>."),
    model: str = typer.Option("claude-sonnet-5-6", "--model"),
    mode: str = typer.Option("tags", "--mode", help="tags (per-route style tags) or summary (per-wall summary)."),
    limit: int = typer.Option(0, "--limit", help="Only the first N walls (for a test)."),
    max_cost: float = typer.Option(25.0, "--max-cost", help="Refuse to submit if the worst-case cost (USD, batch prices) is above this."),
) -> None:
    """Submit a batch. Needs ANTHROPIC_API_KEY. Billed by the API."""
    from .enrich import estimate, prepare, run_dir_for, submit, worst_case_cost

    _, requests = prepare(areas, model, mode)
    if limit:
        requests = requests[:limit]
    worst = worst_case_cost(estimate(requests), model)
    typer.echo(f"Worst-case cost (every request hits its output cap): ${worst:.2f}; limit ${max_cost:.2f}")
    if worst > max_cost:
        raise typer.BadParameter(f"worst case ${worst:.2f} is over --max-cost ${max_cost:.2f}; raise it, use --limit, or pick a cheaper model")
    typer.echo(f"Batch id: {submit(requests, run_dir_for(name))} ({len(requests)} requests)")


@enrich_app.command("collect")
def enrich_collect(name: str = typer.Argument(...), wait: bool = typer.Option(True, "--wait/--no-wait")) -> None:
    """Fetch results of a submitted batch into data/enrich/<name>/results.jsonl."""
    from .enrich import collect, run_dir_for

    typer.echo(json.dumps(collect(run_dir_for(name), wait), indent=2))


@enrich_app.command("apply")
def enrich_apply(
    pack_dir: Path = typer.Argument(..., help="A built pack folder, e.g. data/packs/redrock."),
    tags: str = typer.Option(None, "--tags", help="Name of a collected tags run."),
    summary: str = typer.Option(None, "--summary", help="Name of a collected summary run."),
    photos: str = typer.Option(None, "--photos", help="Name of a collected photo-classification run."),
) -> None:
    """Write enrich.js (style tags with evidence, wall summaries) into a built pack. Raw text is never changed."""
    from .enrich import apply_to_pack, run_dir_for

    typer.echo(json.dumps(apply_to_pack(run_dir_for(tags) if tags else None, run_dir_for(summary) if summary else None, pack_dir, run_dir_for(photos) if photos else None)))


@enrich_app.command("photos-submit")
def enrich_photos_submit(
    pack_dir: Path = typer.Argument(..., help="A built pack folder (its photos/thumb files are what get classified)."),
    areas: list[str] = typer.Argument(...),
    name: str = typer.Option(..., "--name"),
    model: str = typer.Option("claude-haiku-5-5", "--model"),
    max_cost: float = typer.Option(5.0, "--max-cost", help="Refuse if the estimated cost (USD, batch prices) is above this."),
) -> None:
    """Classify each photo (topo / labelled wall / wall / climber / other) with a vision model, as batches."""
    from .builder import apply_profile, collect_pack_data
    from .enrich import BATCH_PRICES, build_photo_requests, run_dir_for, submit_chunked

    data = collect_pack_data(areas)
    apply_profile(data, "full")
    requests = build_photo_requests(pack_dir, data["photos"], model)
    key = next((k for k in BATCH_PRICES if k in model), "opus")
    est = len(requests) * (700 * BATCH_PRICES[key][0] + 120 * BATCH_PRICES[key][1]) / 1e6  # ~700 input and <=120 output tokens each
    typer.echo(f"{len(requests)} photos; worst-case about ${est:.2f}; limit ${max_cost:.2f}")
    if est > max_cost:
        raise typer.BadParameter("over --max-cost")
    typer.echo(f"Batches: {submit_chunked(requests, run_dir_for(name))}")
