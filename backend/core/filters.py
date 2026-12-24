"""File filtering by size, date, and extension."""

from __future__ import annotations

from collections.abc import Collection
from datetime import datetime

from .safety import file_stat, reserved_part
from .scanner import file_ext


def apply_filters(
    files: list[str],
    min_size_mb: float | None = None,
    max_size_mb: float | None = None,
    after_date: str | None = None,
    before_date: str | None = None,
    ext_whitelist: list[str] | None = None,
    ext_blacklist: list[str] | None = None,
    known: Collection[str] = (),
) -> list[str]:
    # None means "no whitelist". An empty list means "nothing is allowed".
    whitelist = _normalize_exts(ext_whitelist) if ext_whitelist is not None else None
    blacklist = _normalize_exts(ext_blacklist) if ext_blacklist else []

    # An extension the user typed counts as one, even if it is only digits.
    known = {*known, *(whitelist or ()), *blacklist}

    after_ts = _parse_date(after_date)
    before_ts = _parse_date(before_date)

    filtered: list[str] = []
    for f in files:
        ext = file_ext(f, known)
        if whitelist is not None and ext not in whitelist:
            continue
        if blacklist and ext in blacklist:
            continue
        if reserved_part(f):
            # Kept without a look: Windows would show the size and date of the file it reads
            # this name as. The plan lists it as left where it is.
            filtered.append(f)
            continue
        st = file_stat(f)  # one look, and never through a link
        if st is None:
            continue
        size_mb = st.st_size / (1024 * 1024)
        if min_size_mb is not None and size_mb < min_size_mb:
            continue
        if max_size_mb is not None and size_mb > max_size_mb:
            continue
        if after_ts is not None and st.st_mtime < after_ts:
            continue
        if before_ts is not None and st.st_mtime > before_ts:
            continue
        filtered.append(f)
    return filtered


def _normalize_exts(exts: list[str]) -> list[str]:
    result: list[str] = []
    for e in exts:
        e = e.strip().lower()
        if e:
            result.append(e if e.startswith('.') else f'.{e}')
    return result


def _parse_date(date_str: str | None) -> float | None:
    if not date_str:
        return None
    try:
        return datetime.strptime(date_str, '%Y-%m-%d').timestamp()
    except ValueError:
        return None
