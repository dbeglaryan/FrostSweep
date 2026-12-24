"""File organization: matching, preview, organize, undo."""

from __future__ import annotations

import logging
import os
from datetime import datetime
from typing import Any, Callable

from . import journal
from .config import ConfigDict, destination_problems
from .mover import PART_PREFIX, explain, real_location, remove_empty_dirs, safe_move
from .scanner import file_ext, known_extensions

logger = logging.getLogger(__name__)


class DestinationError(ValueError):
    """A saved destination is not safe to use, so nothing was moved."""


ProgressCallback = Callable[[int, int, str], None] | None

MAX_NAME_TRIES = 100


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
                    config.get("other_files_location", os.path.expanduser('~/Downloads/Other')),
                    subfolder
                )
            else:
                destination = config.get(f"{category}_location")
            break
    # True catch-all: unmatched extensions go to other_files
    if not matched:
        subfolder = file_extension.lstrip(".").upper() if file_extension else "UNKNOWN"
        destination = os.path.join(
            config.get("other_files_location", os.path.expanduser('~/Downloads/Other')),
            subfolder
        )
    return destination, category_tag


def _check_destinations(config: ConfigDict) -> None:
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
    """A path in folder that is free on disk and not promised to another file in this plan.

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


def _same_folder(a: str, b: str) -> bool:
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False  # the destination does not exist yet


def plan_moves(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = "Rename",
) -> dict[str, Any]:
    """Decide every move without touching the disk. Preview, dry run and the real run share this."""
    _check_destinations(config)  # one bad destination stops the whole run before it starts
    known = known_extensions(config)
    items: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    in_place = 0
    seen_names: set[str] = set()
    taken: dict[str, int] = {}
    for fp in files:
        base = os.path.basename(fp)
        if base.startswith(PART_PREFIX):
            continue
        try:
            destination, category = match_category_and_destination(
                file_ext(fp, known), config, categories)
            if not destination:
                continue
            if _same_folder(os.path.dirname(fp), destination):
                in_place += 1
                continue
            is_dup = base in seen_names
            if is_dup and dup_strategy == "Skip duplicates":
                continue
            seen_names.add(base)
            items.append({
                'src': os.path.abspath(fp),
                'dst': os.path.abspath(_free_path(destination, base, taken)),
                'category': category,
                'duplicate': is_dup,
            })
        except Exception as e:
            logger.error(f"Error planning {fp}: {e}")
            errors.append({'file': base, 'error': explain(e)})
    return {'items': items, 'errors': errors, 'in_place': in_place, 'taken': taken}


def build_preview(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = "Rename",
) -> list[dict[str, Any]]:
    files = [f for f in files if os.path.isfile(f)]
    return [
        {
            'current_path': i['src'],
            'destination_path': i['dst'],
            'category': i['category'],
            'duplicate': i['duplicate'],
        }
        for i in plan_moves(files, config, categories, dup_strategy)['items']
    ]


def organize_files(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = "Rename",
    dry_run: bool = False,
    progress_callback: ProgressCallback = None,
    journal_dir: str | None = None,
    folder: str = "",
) -> dict[str, Any]:
    """Move files. With journal_dir, raises OSError before the first move if the journal
    cannot be written."""
    only_files = [f for f in files if os.path.isfile(f)]
    plan = plan_moves(only_files, config, categories, dup_strategy)
    items: list[dict[str, Any]] = plan['items']
    errors: list[dict[str, str]] = plan['errors']
    log_data: list[dict[str, Any]] = []
    total_size = 0

    run = journal.Run()
    run.items = dict(enumerate(items))
    if journal_dir and items and not dry_run:
        run = journal.start(journal_dir, folder, items)
    try:
        for n, item in enumerate(items):
            if progress_callback:
                progress_callback(n + 1, len(items), os.path.basename(item['src']))
            now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            new_path = item['dst']
            if not dry_run:
                try:
                    new_path = _move_item(run, n, item, plan['taken'])
                except Exception as e:
                    logger.error(f"Error moving {item['src']}: {e}")
                    errors.append({'file': os.path.basename(item['src']), 'error': explain(e)})
                    run.finish(n, 'failed', run.items[n]['dst'])
                    continue
                run.finish(n, 'moved', time=now)
                try:
                    total_size += os.path.getsize(new_path)
                except OSError:
                    pass
            log_data.append({
                'time': now,
                'original_path': item['src'],
                'new_path': new_path,
                'category': item['category'],
                'dry_run': dry_run,
            })
    finally:
        run.close()

    created = run.made_dirs()
    if errors:
        # A move that failed may have left one empty.
        created = remove_empty_dirs(created, run.made_at())

    moves = [] if dry_run else [(e['original_path'], e['new_path']) for e in log_data]
    return {
        'dry_run': dry_run,
        'total_processed': len(only_files),
        'total_moved': len(moves),
        'total_size_bytes': total_size,
        'already_organized': plan['in_place'],
        'log_data': log_data,
        'moves': moves,
        'created_dirs': created,
        'errors': errors,
    }


def _move_item(run: journal.Run, n: int, item: dict[str, Any], taken: dict[str, int]) -> str:
    dst: str = item['dst']
    destination = os.path.dirname(dst)
    made = _missing_dirs(destination)
    if made:
        try:
            # On disk before the folders exist, so Undo can remove them even after a crash.
            # Where each one leads tells it apart later from a folder behind a new link.
            run.mark(n, 'plan', sync=True, made=made, real=[real_location(d) for d in made])
        except (OSError, ValueError) as e:
            # Not a reason to stop: losing this record only leaves empty folders after Undo.
            logger.error(f"Could not record the new folders for Undo: {e}")
    os.makedirs(destination, exist_ok=True)
    for _ in range(MAX_NAME_TRIES):
        try:
            safe_move(item['src'], dst, run.part(n, dst),
                      lambda: run.mark(n, 'plan', sync=True, copied=True))
            return dst
        except FileExistsError:
            # Someone took the name after we planned it. The new name must be on disk before
            # the move, or recovery could mistake the other program's file for ours.
            dst = _free_path(destination, os.path.basename(item['src']), taken)
            run.mark(n, 'plan', sync=True, dst=dst)
    raise OSError(f"could not find a free name in {destination}")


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
