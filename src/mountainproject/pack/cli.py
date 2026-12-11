"""``mountainproject-pack``: build an offline crag pack for one area."""

from __future__ import annotations

import json
from pathlib import Path

import typer

app = typer.Typer(no_args_is_help=True, help="Build offline crag packs from Mountain Project exports.")


@app.command("build")
def build(
    area: str = typer.Argument(..., help="Area name, id or URL (must resolve to exactly one area)."),
    output_dir: Path = typer.Option(None, "--output-dir", help="Default: data/packs/<slug>."),
    no_download: bool = typer.Option(False, "--no-download", help="Skip photo downloads."),
    delay_seconds: float = typer.Option(0.2, "--delay-seconds", help="Pause between photo requests."),
) -> None:
    from .builder import build_pack

    slug = "".join(c if c.isalnum() else "_" for c in area.lower()).strip("_")
    target = output_dir or Path("data/packs") / slug
    summary = build_pack(area, target, download=not no_download, delay=delay_seconds)
    typer.echo(json.dumps(summary, indent=2))
    typer.echo(f"Pack: {target}/index.html")
