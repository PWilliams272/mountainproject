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


def collect(run_dir: Path, wait: bool = True) -> dict[str, int]:
    import anthropic

    client = anthropic.Anthropic()
    batch_id = json.loads((run_dir / "batch.json").read_text())["id"]
    while True:
        batch = client.messages.batches.retrieve(batch_id)
        if batch.processing_status == "ended" or not wait:
            break
        time.sleep(30)
    if batch.processing_status != "ended":
        return {"pending": batch.request_counts.processing}
    ok = bad = 0
    with (run_dir / "results.jsonl").open("w") as out:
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


def apply_to_pack(tag_run: Path | None, summary_run: Path | None, pack_dir: Path) -> dict[str, int]:
    """Write ``enrich.js`` into a built pack from collected runs. Tags carry their evidence quote; raw text is untouched."""
    out: dict[str, Any] = {"routes": {}, "areas": {}}
    allowed = set(TAGS)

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
    (pack_dir / "enrich.js").write_text("window.ENRICH = " + json.dumps(out, separators=(",", ":")) + ";\n", encoding="utf-8")
    return {"routes": len(out["routes"]), "walls": len(out["areas"])}


# Batch API prices in USD per million tokens (input, output), from Anthropic's pricing page.
BATCH_PRICES = {"haiku": (0.05, 0.25), "sonnet": (1.0, 5.0), "opus": (2.0, 10.0)}


def worst_case_cost(est: dict[str, float], model: str) -> float:
    """Upper bound: estimated input tokens plus every request using its full max_tokens of output."""
    key = next((k for k in BATCH_PRICES if k in model), "opus")
    pin, pout = BATCH_PRICES[key]
    return (est["input_tokens_est"] * pin + est["output_tokens_cap"] * pout) / 1e6
