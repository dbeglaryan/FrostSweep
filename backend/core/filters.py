"""File filtering by size, date, and extension."""

from __future__ import annotations

from datetime import datetime, timezone

from .jobs import UNWATCHED, Watch
from .rules import compile_rules
from .safety import file_stat, reserved_part


def apply_filters(
    files: list[str],
    min_size_mb: float | None = None,
    max_size_mb: float | None = None,
    after_date: str | None = None,
    before_date: str | None = None,
    ext_whitelist: list[str] | None = None,
    ext_blacklist: list[str] | None = None,
    job: Watch = UNWATCHED,
) -> list[str]:
    """The files that pass every filter given. A file passes a list of types exactly when a
    category with just those types would take it, so the filters agree with the plan: '.log'
    keeps app.log.1, '.tar.gz' keeps backup.tar.gz and '*.pdf' keeps PDFs. A typed type
    counts as one even if it is only digits, such as '.001'. job can stop it between two files.
    """
    # None means "no whitelist". An empty list means "nothing is allowed".
    keep = compile_rules({'keep': ext_whitelist}) if ext_whitelist is not None else None
    drop = compile_rules({'drop': ext_blacklist}) if ext_blacklist else None

    after_ts = _parse_date(after_date)
    before_ts = _parse_date(before_date)

    filtered: list[str] = []
    for f in files:
        job.look(f)
        if keep is not None and keep.match(f).category != 'keep':
            continue
        if drop is not None and drop.match(f).category == 'drop':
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


def _parse_date(date_str: str | None) -> float | None:
    if not date_str:
        return None
    # Raises ValueError for text that is no date. Without its filter, a run would move more files
    # than asked.
    day = datetime.strptime(date_str, '%Y-%m-%d')
    try:
        return day.timestamp()
    except (OSError, OverflowError, ValueError):
        # Too early or too late for this system's clock, as 1969 is on Windows. The date field
        # sends such years while someone types. As a day of UTC it is less than a day off.
        return day.replace(tzinfo=timezone.utc).timestamp()
