"""Grade parsing for filters: map a Mountain Project grade string to a system and a sort key."""

from __future__ import annotations

import re

_YDS = re.compile(r"^5\.(\d{1,2})([abcd](?:/[abcd])?)?([+-])?")
_V = re.compile(r"^V(\d{1,2})?(?:-(\d{1,2}))?([+-]|-easy)?", re.IGNORECASE)
_LETTER = {"a": 0.0, "b": 1.0, "c": 2.0, "d": 3.0}


def parse_grade(raw: str | None) -> tuple[str | None, str | None, float | None]:
    """Return ``(display, system, sort_key)`` for a grade like ``"5.10a YDS 6a French ..."``.

    ``system`` is ``"yds"`` (rope), ``"v"`` (boulder) or ``None`` when it cannot be read.
    Keys are comparable only within one system.
    """
    if not raw:
        return None, None, None
    text = raw.strip().split(" YDS")[0].split(" ")[0] if raw.strip().startswith(("5.", "V", "v")) else ""
    match = _YDS.match(text)
    if match:
        number = int(match.group(1))
        letters = (match.group(2) or "").split("/")
        letter = sum(_LETTER[c] for c in letters if c) / max(len(letters), 1) if match.group(2) else 1.5
        bump = {"+": 0.5, "-": -0.5}.get(match.group(3) or "", 0.0)
        return text, "yds", number * 4 + letter + bump
    match = _V.match(text)
    if match:
        if match.group(1) is None:
            return text, "v", -1.0
        value = float(match.group(1))
        if match.group(2):
            value = (value + float(match.group(2))) / 2
        suffix = match.group(3) or ""
        value += {"+": 0.3, "-": -0.3, "-easy": -0.6}.get(suffix, 0.0)
        return text, "v", value
    return None, None, None
