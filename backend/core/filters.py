"""File filtering by size, date, and extension."""

from __future__ import annotations

import os
from collections.abc import Collection
from datetime import datetime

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
        if not os.path.isfile(f):
            continue
        try:
            size_mb = os.path.getsize(f) / (1024 * 1024)
        except OSError:
            continue

        ext = file_ext(f, known)

        if min_size_mb is not None and size_mb < min_size_mb:
            continue
        if max_size_mb is not None and size_mb > max_size_mb:
            continue
        if after_ts is not None:
            try:
                if os.path.getmtime(f) < after_ts:
                    continue
            except OSError:
                continue
        if before_ts is not None:
            try:
                if os.path.getmtime(f) > before_ts:
                    continue
            except OSError:
                continue
        if whitelist is not None and ext not in whitelist:
            continue
        if blacklist and ext in blacklist:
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
