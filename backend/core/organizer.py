"""File organization: matching, planning, carrying out a plan, undo."""

from __future__ import annotations

import logging
import os
import unicodedata
from collections.abc import Iterable
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import Any, Callable

from . import duplicates, journal, safety
from .config import ConfigDict, destination_problems
from .mover import PART_PREFIX, explain, real_location, remove_empty_dirs, safe_move
from .scanner import file_ext, known_extensions

logger = logging.getLogger(__name__)


class DestinationError(ValueError):
    """A saved destination is not safe to use, so nothing was moved."""


ProgressCallback = Callable[[int, int, str], None] | None

MAX_NAME_TRIES = 100

# What to do when a file of the same name is already there. Any other value is refused.
RENAME = "Rename"
SKIP_IDENTICAL = "Skip duplicates"

ALREADY_THERE = "Already in the right folder"
NAME_TAKEN = "Its new name was taken after the plan was made"

# How each reason of the scan reads in the plan. A folder kept whole is one row.
_LEFT_ALONE = {
    'project': "Project folder, kept whole",
    'app': "App folder, kept whole",
    'link': "Link",
    'system': "System, program or app data folder",
    'hidden': "Hidden",
    'unfinished': "Unfinished download",
    'cloud-only': "Cloud-only file",
    'unreadable': "Could not be read",
    'special': "Special file",
    'unknown type': "Type in no category",
}


def match_category_and_destination(
    file_extension: str, config: ConfigDict, categories: list[str],
) -> tuple[str | None, str]:
    destination: str | None = None
    category_tag = "other_files"
    matched = False
    for category in categories:
        cat_exts = config.get(category, [])
        if not isinstance(cat_exts, list):
            continue
        if file_extension in [e.lower() for e in cat_exts]:
            category_tag = category
            matched = True
            if category == "other_files":
                subfolder = file_extension.lstrip(".").upper() or "UNKNOWN"
                destination = os.path.join(
                    config.get("other_files_location") or os.path.expanduser('~/Downloads/Other'),
                    subfolder
                )
            else:
                destination = config.get(f"{category}_location")
            break
    # True catch-all: unmatched extensions go to other_files
    if not matched:
        subfolder = file_extension.lstrip(".").upper() if file_extension else "UNKNOWN"
        destination = os.path.join(
            config.get("other_files_location") or os.path.expanduser('~/Downloads/Other'),
            subfolder
        )
    return destination, category_tag


def check_destinations(config: ConfigDict) -> None:
    """Raise DestinationError, naming every category, if a saved destination is not safe to use."""
    problems = destination_problems(config)
    if problems:
        raise DestinationError(' '.join(problems))


def _missing_dirs(path: str) -> list[str]:
    """The folders on the way to path that do not exist yet, outermost first."""
    missing: list[str] = []
    current = path
    while not os.path.lexists(current):
        parent = os.path.dirname(current)
        if parent == current:
            break  # a drive that is not there; the move fails and says so
        missing.append(current)
        current = parent
    return missing[::-1]


def _free_path(folder: str, base: str, taken: dict[str, int]) -> str:
    """A path in folder that is free on disk and not promised to another file. Undo uses it.

    taken maps a promised path to the next suffix to try for that name.
    """
    root, ext = os.path.splitext(base)
    key = os.path.normcase(os.path.join(folder, base))
    n = taken.get(key, 0)
    while True:
        path = os.path.join(folder, f"{root}_{n}{ext}" if n else base)
        n += 1
        path_key = os.path.normcase(path)
        if path_key not in taken and not os.path.lexists(path):
            taken[path_key] = 1
            taken[key] = n
            return path


@dataclass(frozen=True)
class PlanItem:
    source: str
    target: str
    category: str
    size: int
    mtime_ns: int
    renamed: bool


@dataclass(frozen=True)
class PlanSkip:
    source: str
    reason: str
    match: str | None = None


@dataclass(frozen=True)
class Plan:
    items: list[PlanItem]
    skipped: list[PlanSkip]


def _name_key(name: str) -> str:
    """Two names with one key may be one file on Windows or macOS."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


def _folder_id(path: str) -> tuple[int, int] | str | None:
    """Which folder path is, however it is spelled or reached. None if it is not there."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    if st.st_ino:
        return st.st_dev, st.st_ino
    return real_location(path)  # some network drives give no file numbers


class _Destination:
    """What one destination folder holds now, plus the names this plan has already given out."""

    def __init__(self, path: str) -> None:
        self.folder_id = _folder_id(path)
        self._entries: list[os.DirEntry[str]] = []
        try:
            with os.scandir(path) as entries:
                self._entries = list(entries)
        except FileNotFoundError:
            pass  # made when the first file moves in
        self.taken = {_name_key(entry.name) for entry in self._entries}
        self._next: dict[str, int] = {}
        self._by_size: dict[int, list[str]] | None = None

    def reserve(self, base: str) -> str:
        """Give out a free name. Case is ignored so the plan is the same on every platform."""
        name = base
        if _name_key(name) in self.taken:
            root, ext = os.path.splitext(base)
            count = self._next.get(_name_key(base), 1)
            while _name_key(f"{root}_{count}{ext}") in self.taken:
                count += 1
            self._next[_name_key(base)] = count + 1
            name = f"{root}_{count}{ext}"
        self.taken.add(_name_key(name))
        return name

    def files_of_size(self, size: int) -> list[str]:
        """Files of this size that are here now or that this plan sends here.

        Only files the scan would move count. A link may lead to the only real copy, and
        reading a cloud-only file downloads it.
        """
        if self._by_size is None:
            self._by_size = {}
            siblings = frozenset(entry.name.lower() for entry in self._entries)
            for entry in self._entries:
                try:
                    # On Windows this uses data the listing already returned, which is also
                    # the only place RECALL_ON_OPEN is reported.
                    st = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if safety.is_link(entry, st) or safety.file_skip_reason(entry.name, st, siblings):
                    continue
                self._by_size.setdefault(st.st_size, []).append(entry.path)
        return self._by_size.setdefault(size, [])


def left_alone_rows(entries: Iterable[dict[str, str]]) -> list[PlanSkip]:
    """The scan's list of what it left alone, as rows of the plan."""
    rows: list[PlanSkip] = []
    for entry in entries:
        reason = _LEFT_ALONE.get(entry['reason'], entry['reason'])
        if entry.get('detail'):
            reason = f"{reason} ({entry['detail']})"
        rows.append(PlanSkip(entry['path'], reason))
    return rows


def build_plan(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
    left_alone: Iterable[dict[str, str]] = (),
) -> Plan:
    """Decide the fate of every file. Moves nothing.

    Every file ends up in items or in skipped, except one that is gone by now. left_alone is
    what the scan did not return, in the scan's own form; it is added to skipped, so the plan
    also lists those. Raises DestinationError first if a saved destination is not safe to use.
    """
    check_destinations(config)  # one bad destination stops the whole run before it starts
    known = known_extensions(config)
    items: list[PlanItem] = []
    skipped: list[PlanSkip] = []
    destinations: dict[str, _Destination] = {}
    source_folders: dict[str, tuple[int, int] | str | None] = {}
    hashes: dict[str, str | None] = {}
    promised: dict[str, str] = {}  # source to target, for the files this plan moves

    def digest(path: str) -> str | None:
        if path not in hashes:
            hashes[path] = duplicates.file_hash(path)
        return hashes[path]

    def plan_one(fp: str, source: str) -> None:
        if not os.path.isfile(fp):
            return
        if os.path.basename(source).startswith(PART_PREFIX):
            skipped.append(PlanSkip(source, "A scratch copy of FrostSweep"))
            return
        folder, category = match_category_and_destination(file_ext(fp, known), config, categories)
        if not isinstance(folder, str) or not folder.strip():
            skipped.append(PlanSkip(source, f"Category '{category}' has no destination folder"))
            return
        # The plan shows where a file really goes, so it holds full paths only.
        folder = os.path.abspath(os.path.expanduser(folder))
        try:
            st = os.stat(fp)
        except OSError as e:
            skipped.append(PlanSkip(source, f"Cannot be read: {e.strerror or e}"))
            return
        key = os.path.normcase(folder)
        if key not in destinations:
            try:
                destinations[key] = _Destination(folder)
            except OSError as e:
                skipped.append(PlanSkip(
                    source, f"Its destination folder cannot be used: {e.strerror or e}"))
                return
        dest = destinations[key]

        # Compared by device and file number, so case and links do not matter.
        parent = os.path.dirname(source)
        if parent not in source_folders:
            source_folders[parent] = _folder_id(parent)
        if dest.folder_id is not None and dest.folder_id == source_folders[parent]:
            skipped.append(PlanSkip(source, ALREADY_THERE))
            return

        # Empty files are all equal, which says nothing, so they are never treated as copies.
        # A link is never a copy either: it may lead to the only real file.
        if dup_strategy == SKIP_IDENTICAL and st.st_size > 0 and not os.path.islink(source):
            same_size = dest.files_of_size(st.st_size)
            own = digest(source) if same_size else None
            match = next((c for c in same_size if own is not None and digest(c) == own), None)
            if match is not None:
                # A copy this plan moves is named where it will be, which is where to look for it.
                skipped.append(PlanSkip(
                    source, "Identical copy", os.path.normpath(promised.get(match, match))))
                return
            same_size.append(source)

        base = os.path.basename(source)
        name = dest.reserve(base)
        target = os.path.join(folder, name)
        promised[source] = target
        items.append(PlanItem(
            source=source, target=target, category=category,
            size=st.st_size, mtime_ns=st.st_mtime_ns, renamed=name != base,
        ))

    for fp in files:
        source = os.path.abspath(fp)  # the journal needs full paths whatever the working folder is
        try:
            plan_one(fp, source)
        except Exception as e:  # one odd file or setting must not stop the plan
            logger.error(f"Error planning {fp}: {e}")
            skipped.append(PlanSkip(source, f"Could not be planned: {explain(e)}"))
    return Plan(items, skipped + left_alone_rows(left_alone))


def _why_not_now(item: PlanItem) -> str | None:
    """Why this item can no longer be carried out as planned, or None if it can."""
    try:
        st = os.stat(item.source)
    except FileNotFoundError:
        return "No longer there"
    if (st.st_size, st.st_mtime_ns) != (item.size, item.mtime_ns):
        return "Changed after the plan was made"
    return None


def _late_skip(item: PlanItem, reason: str) -> PlanSkip:
    """A row for a file that no longer fits the plan. A taken name is named, as a copy is."""
    return PlanSkip(item.source, reason, item.target if reason == NAME_TAKEN else None)


def _make_folder(run: journal.Run, n: int, folder: str) -> None:
    made = _missing_dirs(folder)
    if made:
        try:
            # On disk before the folders exist, so Undo can remove them even after a crash.
            # Where each one leads tells it apart later from a folder behind a new link.
            run.mark(n, 'plan', sync=True, made=made, real=[real_location(d) for d in made])
        except (OSError, ValueError) as e:
            # Not a reason to stop: losing this record only leaves empty folders after Undo.
            logger.error(f"Could not record the new folders for Undo: {e}")
    os.makedirs(folder, exist_ok=True)


def execute_plan(
    plan: Plan,
    progress_callback: ProgressCallback = None,
    journal_dir: str | None = None,
    folder: str = "",
) -> dict[str, Any]:
    """Carry out a plan exactly. It never picks another name or folder: the user approved these.

    A file that no longer fits the plan is left where it is and reported. With journal_dir,
    raises OSError before the first move if the undo record cannot be written.
    """
    # A journal line claims its name for this run: after a crash, recovery takes a file found at
    # that name for one the run moved, so Undo would move it, and on macOS and Linux an empty one
    # would be deleted. The plan may have waited on screen for a long time, so only what can
    # still be carried out now is written down.
    late: list[PlanSkip] = []
    todo: list[PlanItem] = []
    for item in plan.items:
        try:
            reason = _why_not_now(item) or (NAME_TAKEN if os.path.lexists(item.target) else None)
        except (OSError, ValueError):
            reason = None  # the move below tries it and reports why it failed
        if reason is None:
            todo.append(item)
        else:
            late.append(_late_skip(item, reason))
    entries = [{'src': i.source, 'dst': i.target, 'category': i.category} for i in todo]
    run = journal.Run()
    run.items = {n: {'s': 'plan', **entry} for n, entry in enumerate(entries)}
    if journal_dir and entries:
        run = journal.start(journal_dir, folder, entries)
    log_data: list[dict[str, Any]] = []
    moves: list[tuple[str, str]] = []
    errors: list[dict[str, str]] = []
    total_size = 0
    try:
        for n, item in enumerate(todo):
            base = os.path.basename(item.source)
            if progress_callback:
                progress_callback(n + 1, len(todo), base)
            now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            try:
                reason = _why_not_now(item)
                if reason is None:
                    _make_folder(run, n, os.path.dirname(item.target))
                    if os.path.lexists(item.target):
                        reason = NAME_TAKEN
                    else:
                        try:
                            safe_move(item.source, item.target, run.part(n, item.target),
                                      lambda: run.mark(n, 'plan', sync=True, copied=True))
                        except FileExistsError:
                            reason = NAME_TAKEN  # taken between the check and the move
            except Exception as e:
                logger.error(f"Error moving {item.source}: {e}")
                errors.append({'file': base, 'error': explain(e)})
                run.finish(n, 'failed', item.target)
                continue
            if reason is not None:
                late.append(_late_skip(item, reason))
                # On disk at once: lost to a power cut, this line would leave the item planned,
                # and recovery could take a file at its name for one the run moved.
                run.finish(n, 'failed', item.target, sync=True)
                continue
            run.finish(n, 'moved', time=now)
            moves.append((item.source, item.target))
            log_data.append(_log_entry(item, now, dry_run=False))
            total_size += item.size
    finally:
        run.close()

    created = run.made_dirs()
    if errors or late:
        # A file that did not move may have left a new folder empty.
        created = remove_empty_dirs(created, run.made_at())
    return {
        'dry_run': False,
        'total_processed': len(plan.items) + len(plan.skipped),
        'total_moved': len(moves),
        'total_size_bytes': total_size,
        'log_data': log_data,
        'moves': moves,
        'created_dirs': created,
        # The plan's own rows first, then the ones found during the run. The UI relies on it.
        'skipped': [asdict(s) for s in [*plan.skipped, *late]],
        'errors': errors,
    }


def _log_entry(item: PlanItem, time: str, dry_run: bool) -> dict[str, Any]:
    return {
        'time': time,
        'original_path': item.source,
        'new_path': item.target,
        'category': item.category,
        'dry_run': dry_run,
    }


def build_preview(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
) -> list[dict[str, Any]]:
    """The plan in the shape of the old preview."""
    return [{
        'current_path': item.source,
        'destination_path': item.target,
        'category': item.category,
        'duplicate': item.renamed,
    } for item in build_plan(files, config, categories, dup_strategy).items]


def organize_files(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
    dry_run: bool = False,
    progress_callback: ProgressCallback = None,
    journal_dir: str | None = None,
    folder: str = "",
    left_alone: Iterable[dict[str, str]] = (),
) -> dict[str, Any]:
    """Plan and, unless dry_run, carry out in one call. The UI does not use this: it approves a plan.

    With journal_dir, raises OSError before the first move if the journal cannot be written.
    """
    plan = build_plan(files, config, categories, dup_strategy, left_alone)
    if dry_run:
        return dry_run_result(plan)
    return execute_plan(plan, progress_callback, journal_dir, folder)


def dry_run_result(plan: Plan) -> dict[str, Any]:
    """The plan in the shape of a run's result. Moves nothing."""
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    return {
        'dry_run': True,
        'total_processed': len(plan.items) + len(plan.skipped),
        'total_moved': 0,
        'total_size_bytes': 0,
        'log_data': [_log_entry(item, now, dry_run=True) for item in plan.items],
        'moves': [],
        'created_dirs': [],
        'skipped': [asdict(s) for s in plan.skipped],
        'errors': [],
    }


def undo_run(run: journal.Run) -> dict[str, Any]:
    """Put back everything from this run that is not back yet. Never replaces a file."""
    success = 0
    errors: list[str] = []
    conflicts: list[dict[str, str]] = []
    try:
        for n in sorted(run.items, reverse=True):
            item = run.items[n]
            if item['s'] != 'moved':
                continue
            src, dst = item['src'], item['dst']
            name = os.path.basename(dst)
            if not os.path.lexists(dst):
                errors.append(f"{name} no longer exists")
                if os.path.isdir(os.path.dirname(dst)):
                    run.finish(n, 'gone')  # else its drive may be unplugged: keep it
                continue
            try:
                target = _undo_item(run, n, src, dst)
            except Exception as e:
                logger.error(f"Error restoring {dst}: {e}")
                errors.append(f"{name}: {explain(e)}")
                run.finish(n, 'moved', run.items[n].get('to'))
                continue
            run.finish(n, 'undone')
            success += 1
            if target != src:
                conflicts.append({'original_path': src, 'restored_as': target})
    finally:
        run.close()
    # Only the empty ones go. A folder still in use, or reached through a new link, stays.
    remove_empty_dirs(run.made_dirs(), run.made_at())
    return {
        'success': success, 'failed': len(errors), 'errors': errors,
        'conflicts': conflicts, 'remaining': len(run.undoable()),
    }


def _undo_item(run: journal.Run, n: int, src: str, dst: str) -> str:
    parent = os.path.dirname(src)
    os.makedirs(parent, exist_ok=True)
    root, ext = os.path.splitext(os.path.basename(src))
    taken: dict[str, int] = {}
    target = src
    for _ in range(MAX_NAME_TRIES):
        if os.path.lexists(target):
            target = _free_path(parent, f"{root} (restored){ext}", taken)
        run.mark(n, 'undoing', to=target, copied=False)
        try:
            safe_move(dst, target, run.part(n, target),
                      lambda: run.mark(n, 'undoing', sync=True, copied=True))
            return target
        except FileExistsError:
            continue
    raise OSError(f"could not find a free name in {parent}")


def undo_moves(moves: list[tuple[str, str]], created_dirs: list[str] | None = None) -> dict[str, Any]:
    """Undo a run that has no journal. Pass the run's created_dirs to remove those left empty."""
    run = journal.Run()
    run.items = {n: {'s': 'moved', 'src': src, 'dst': dst} for n, (src, dst) in enumerate(moves)}
    result = undo_run(run)
    remove_empty_dirs(created_dirs or [])
    return result
