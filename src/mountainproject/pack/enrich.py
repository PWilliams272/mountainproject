"""LLM enrichment of route and wall text: style tags and per-wall summaries (Message Batches API).

One request per wall. The model reads the wall's description, approach and comments plus each route's
description, location, protection and comments, and returns JSON: a wall summary and tags per route.
Every tag and summary carries the source sentence it came from. The raw text is never altered or replaced;
results go to ``data/enrich/<run>/`` as JSONL and are merged next to the raw text.
"""

from __future__ import annotations

import json
import re
import time
from pathlib import Path
from typing import Any

from .builder import collect_pack_data

DEFAULT_MODEL = "claude-haiku-5-5"
MAX_ROUTE_COMMENT_CHARS = 6000  # per route; the longest threads are mostly chatter

TAGS = [
    "slabby", "vertical", "overhanging", "roofy", "juggy", "crimpy", "pockets", "slopey", "technical",
    "powerful", "sustained", "pumpy", "runout", "well-protected", "reachy", "dyno", "crack", "offwidth",
    "chimney", "arete", "corner", "face", "traverse", "highball", "scary", "classic", "sandbagged",
    "soft-for-grade", "loose-rock", "polished", "beginner-friendly", "short", "long-approach-needed",
]

_RULES = f"""For each route: "tags" is a list of objects {{"tag": ..., "evidence": ...}}. Use only tags from this list:
{", ".join(TAGS)}.
"evidence" is a short quote (at most 15 words) copied from the text that supports the tag. Give at most 6 tags per route.
If nothing supports a tag, do not add it.
Also give "grade_opinion": "soft", "fair", "hard" or null, only if comments clearly say so, with "grade_evidence".
Tag rules: if you give grade_opinion "soft" also add the tag soft-for-grade; if "hard" also add sandbagged.
Use crack only when the text describes the climbing itself as crack climbing, not for gear placed in cracks.
Use a tag for the climbing's own character, not for gear lists or approach notes unless the tag is about those.
Never invent details. If a route has no useful text, return an empty tags list."""

SYSTEMS = {
    "tags": "You read Mountain Project text about one climbing wall and its routes and return JSON only.\n\n" + _RULES
    + '\n\nReturn exactly: {"routes": [{"id": str, "tags": [...], "grade_opinion": str|null, "grade_evidence": str|null}]}',
    "summary": """You read Mountain Project text about one climbing wall and its routes and return JSON only.

"wall_summary" is 3-5 plain sentences on what the wall is like: rock and orientation, approach, who it suits, the best
or most notable routes by name, and hazards (loose rock, runouts, old bolts, rappel problems, crowds, sun or shade).
Use only what the text says. Never invent details.

Return exactly: {"wall_summary": str}""",
}
SYSTEM = SYSTEMS["tags"]  # kept for imports that expect one prompt


def _wall_prompts(data: dict[str, Any]) -> dict[str, tuple[dict[str, Any], str]]:
    areas = {a["id"]: a for a in data["areas"]}
    comments: dict[str, list[str]] = {}
    for c in data["comments"]:
        comments.setdefault(f'{c["pt"]}:{c["pid"]}', []).append(f'{c.get("body") or ""}'.strip())
    by_wall: dict[str, list[dict[str, Any]]] = {}
    for r in data["routes"]:
        by_wall.setdefault(r["area"], []).append(r)
    prompts: dict[str, tuple[dict[str, Any], str]] = {}
    for wid, routes in by_wall.items():
        wall = areas.get(wid)
        if wall is None:
            continue
        parts = [f'WALL: {wall["n"]}', f'DESCRIPTION: {wall.get("desc") or ""}', f'GETTING THERE: {wall.get("access") or ""}']
        parts += [f"WALL COMMENT: {t}" for t in comments.get(f"area:{wid}", []) if t]
        for r in routes:
            text = "\n".join(t for t in comments.get(f'route:{r["id"]}', []) if t)[:MAX_ROUTE_COMMENT_CHARS]
            parts.append(
                f'\nROUTE id={r["id"]} name={r["n"]} grade={r.get("g") or "?"} types={",".join(r.get("types") or [])}\n'
                f'DESCRIPTION: {r.get("desc") or ""}\nLOCATION: {r.get("loc") or ""}\nPROTECTION: {r.get("prot") or ""}\nCOMMENTS:\n{text}'
            )
        prompts[wid] = (wall, "\n".join(parts))
    return prompts


def _thinking_params(model: str) -> dict[str, Any]:
    """Keep thinking off or minimal: the task is extraction, and thinking tokens eat the output cap."""
    if "haiku" in model:
        return {"thinking": {"type": "disabled"}}
    return {"thinking": {"type": "adaptive"}, "output_config": {"effort": "low"}}


def build_requests(data: dict[str, Any], model: str, mode: str = "tags") -> list[dict[str, Any]]:
    return [
        {"custom_id": f"wall-{wid}", "params": {"model": model, "max_tokens": (1500 + 420 * len(data_routes)) if mode == "tags" else 1200, **_thinking_params(model), "system": SYSTEMS[mode],
                                                 "messages": [{"role": "user", "content": prompt}]}}
        for wid, (wall, prompt) in _wall_prompts(data).items()
        for data_routes in [[r for r in data["routes"] if r["area"] == wid]]
    ]


def estimate(requests: list[dict[str, Any]]) -> dict[str, float]:
    chars = sum(len(r["params"]["messages"][0]["content"]) + len(SYSTEM) for r in requests)
    return {"requests": len(requests), "input_chars": chars, "input_tokens_est": chars / 3.6 * 1.3,
            "output_tokens_cap": sum(r["params"]["max_tokens"] for r in requests)}


def submit(requests: list[dict[str, Any]], run_dir: Path) -> str:
    import anthropic

    run_dir.mkdir(parents=True, exist_ok=True)
    batch = anthropic.Anthropic().messages.batches.create(requests=requests)
    (run_dir / "batch.json").write_text(json.dumps({"id": batch.id, "n": len(requests)}))
    return batch.id


def submit_chunked(requests: list[dict[str, Any]], run_dir: Path, chunk: int = 3000) -> list[str]:
    """Submit in several batches (image payloads can exceed one batch's size limit)."""
    import anthropic

    run_dir.mkdir(parents=True, exist_ok=True)
    client = anthropic.Anthropic()
    ids = [client.messages.batches.create(requests=requests[i : i + chunk]).id for i in range(0, len(requests), chunk)]
    (run_dir / "batch.json").write_text(json.dumps({"ids": ids, "n": len(requests)}))
    return ids


def collect(run_dir: Path, wait: bool = True) -> dict[str, int]:
    import anthropic

    client = anthropic.Anthropic()
    meta = json.loads((run_dir / "batch.json").read_text())
    batch_ids = meta.get("ids") or [meta["id"]]
    while True:
        batches = [client.messages.batches.retrieve(b) for b in batch_ids]
        if all(b.processing_status == "ended" for b in batches) or not wait:
            break
        time.sleep(30)
    if not all(b.processing_status == "ended" for b in batches):
        return {"pending": sum(b.request_counts.processing for b in batches)}
    ok = bad = 0
    with (run_dir / "results.jsonl").open("w") as out:
        for batch_id in batch_ids:
            for item in client.messages.batches.results(batch_id):
                row: dict[str, Any] = {"custom_id": item.custom_id, "type": item.result.type}
                if item.result.type == "succeeded":
                    text = "".join(b.text for b in item.result.message.content if b.type == "text")
                    match = re.search(r"\{.*\}", text, re.S)
                    try:
                        row["parsed"] = json.loads(match.group(0)) if match else None
                    except json.JSONDecodeError:
                        row["parsed"] = None
                    row["raw"] = text
                    row["usage"] = {"in": item.result.message.usage.input_tokens, "out": item.result.message.usage.output_tokens}
                if item.result.type == "errored":
                    row["error"] = str(getattr(item.result, "error", ""))[:400]
                ok += row.get("parsed") is not None
                bad += row.get("parsed") is None
                out.write(json.dumps(row) + "\n")
    return {"ok": ok, "failed": bad}


def run_dir_for(name: str) -> Path:
    return Path("data/enrich") / name


def prepare(areas: list[str], model: str, mode: str = "tags") -> tuple[dict[str, Any], list[dict[str, Any]]]:
    data = collect_pack_data(areas)
    return data, build_requests(data, model, mode)


def apply_to_pack(tag_run: Path | None, summary_run: Path | None, pack_dir: Path, photo_run: Path | None = None) -> dict[str, int]:
    """Write ``enrich.js`` into a built pack from collected runs. Tags carry their evidence quote; raw text is untouched."""
    out: dict[str, Any] = {"routes": {}, "areas": {}, "photos": {}}
    allowed = set(TAGS)
    old = pack_dir / "enrich.js"
    if old.exists():  # keep earlier parts when only one run is applied
        try:
            out.update({k: v for k, v in json.loads(old.read_text().split("=", 1)[1].rstrip().rstrip(";")).items() if k in out})
        except (ValueError, IndexError):
            pass
    if tag_run is not None:
        out["routes"] = {}
    if summary_run is not None:
        out["areas"] = {}

    def rows(run: Path | None):
        if run is None or not (run / "results.jsonl").exists():
            return
        for line in (run / "results.jsonl").open():
            row = json.loads(line)
            if row.get("parsed"):
                yield row["parsed"], row["custom_id"].removeprefix("wall-")

    for parsed, _ in rows(tag_run):
        for r in parsed.get("routes") or []:
            tags = [[t["tag"], (t.get("evidence") or "")[:200]] for t in r.get("tags") or [] if isinstance(t, dict) and t.get("tag") in allowed]
            entry: dict[str, Any] = {"t": tags}
            if r.get("grade_opinion") in ("soft", "hard"):
                entry["o"], entry["oq"] = r["grade_opinion"], (r.get("grade_evidence") or "")[:200]
            if tags or "o" in entry:
                out["routes"][str(r["id"])] = entry
    for parsed, wid in rows(summary_run):
        if parsed.get("wall_summary"):
            out["areas"][wid] = parsed["wall_summary"]
    if photo_run is not None:
        out["photos"] = {}
        for parsed, pid in rows(photo_run):
            if parsed.get("label") in PHOTO_LABELS:
                out["photos"][pid.removeprefix("photo-")] = parsed["label"]
    (pack_dir / "enrich.js").write_text("window.ENRICH = " + json.dumps(out, separators=(",", ":")) + ";\n", encoding="utf-8")
    return {"routes": len(out["routes"]), "walls": len(out["areas"]), "photos": len(out["photos"])}


# Batch API prices in USD per million tokens (input, output), from Anthropic's pricing page.
BATCH_PRICES = {"haiku": (0.05, 0.25), "sonnet": (1.0, 5.0), "opus": (2.0, 10.0)}


def worst_case_cost(est: dict[str, float], model: str) -> float:
    """Upper bound: estimated input tokens plus every request using its full max_tokens of output."""
    key = next((k for k in BATCH_PRICES if k in model), "opus")
    pin, pout = BATCH_PRICES[key]
    return (est["input_tokens_est"] * pin + est["output_tokens_cap"] * pout) / 1e6


# ---------- photo classification (vision): decides gallery order, never hides a photo
PHOTO_LABELS = ["topo_photo", "topo_page", "topo_sketch", "wall_map", "labelled_wall", "wall", "climber_wall", "climber", "other"]
PHOTO_SYSTEM = """You classify one Mountain Project photo for a crag guide. The goal is to rank photos by how well they help a climber work out WHERE on a wall or crag they are. Return JSON only: {"label": ..., "why": ...}.
Labels, best first:
- topo_photo: a real photograph of rock with route lines, numbers, arrows, bolts or other markings drawn or overlaid on it.
- topo_page: a guidebook page, scan or screenshot (text, grades, several routes, a photo or diagram with routes marked) that shows where routes are.
- topo_sketch: a black-and-white or simple line drawing / cartoon of the wall or crag with routes indicated. Not a photograph.
- wall_map: a map, aerial or satellite view, or plan view of an area or crag with walls, trails, parking or routes marked.
- labelled_wall: a photo of a cliff or boulder with text labels (route names or grades) added, but no drawn lines.
- wall: a clear plain photo of the cliff, wall or boulder itself, with the rock features visible.
- climber_wall: a person climbing, belaying or posing, but the rock face behind them is clearly visible and shows distinctive features (cracks, ledges, roofs, colour changes).
- climber: a person is the main subject and the rock is mostly hidden, close up or featureless.
- other: scenery, camp, car, close-up of holds or gear, people at the base, anything else.
If it is a drawn diagram or a page of a guidebook, prefer topo_page or topo_sketch over other. "why" is under 12 words. The caption is only a hint; trust the image."""


def build_photo_requests(pack_dir: Path, photos: list[dict[str, Any]], model: str) -> list[dict[str, Any]]:
    import base64

    reqs, seen = [], set()
    for p in photos:
        if p["id"] in seen:  # the same photo can be attached to several routes or areas
            continue
        seen.add(p["id"])
        f = pack_dir / "photos" / "thumb" / f'{p["id"]}.jpg'
        if not f.exists():
            continue
        raw = f.read_bytes()
        media = "image/png" if raw[:8] == b"\x89PNG\r\n\x1a\n" else "image/gif" if raw[:3] == b"GIF" else "image/webp" if raw[8:12] == b"WEBP" else "image/jpeg"
        data = base64.standard_b64encode(raw).decode()
        reqs.append({"custom_id": f'photo-{p["id"]}', "params": {
            "model": model, "max_tokens": 120, **_thinking_params(model), "system": PHOTO_SYSTEM,
            "messages": [{"role": "user", "content": [
                {"type": "image", "source": {"type": "base64", "media_type": media, "data": data}},
                {"type": "text", "text": f'Caption: {p.get("title") or "(none)"}\nMountain Project already flags this as a topo: {p["kind"] == "topo"}'},
            ]}]}})
    return reqs


def classify_sync(requests: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Run a few requests directly (not as a batch) for a quick test."""
    import anthropic

    client = anthropic.Anthropic()
    out = []
    for r in requests:
        msg = client.messages.create(**r["params"])
        text = "".join(b.text for b in msg.content if b.type == "text")
        m = re.search(r"\{.*\}", text, re.S)
        try:
            parsed = json.loads(m.group(0)) if m else None
        except json.JSONDecodeError:
            parsed = None
        out.append({"id": r["custom_id"].removeprefix("photo-"), "parsed": parsed, "usage": [msg.usage.input_tokens, msg.usage.output_tokens]})
    return out
