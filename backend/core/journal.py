"""Durable record of every run, so Undo survives a crash, a restart and a failed undo.

One JSON-lines file per run. The first line describes the run. Every other line is
{"n": item number, "s": state, ...}; for each item the last line wins.

  plan     about to move src to dst (all plan lines reach the disk before the first move)
           set=number: files with one number are kept together. Stop never splits them
           copied=true: a complete cross-drive copy exists, src may be deleted
           made=[...]: folders about to be created for this item, outermost first
           real=[...]: where each of them really leads, links resolved
  moved    the file is at dst
  failed   nothing moved, also because the run was stopped before it came to this item
  undoing  about to move dst back to "to"
  undone   the file is back at "to"
  gone     the file was no longer at dst when undo ran

"part" on a finished item is a scratch copy that could not be deleted yet.

Undo removes the "made" folders that are empty, also after a restart. So does recovery
for a run that moved nothing, because a crash can stop a run between the two steps. A
folder that no longer leads to its "real" location is reached through a link put in later,
so it stays.
"""

from __future__ import annotations

import json
import logging
import os
import sys
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from typing import IO, Any

from .mover import (
    PART_PREFIX, discard, discard_claim, remove_empty_dirs, rename_exclusive, sync_folder,
)

logger = logging.getLogger(__name__)

VERSION = 1
KEEP_RUNS = 20


class Busy(Exception):
    """Another run or undo is active, in this process or another one."""


class Run:
    """One run. With path None it lives in memory only."""

    def __init__(self, path: str | None = None, **info: Any) -> None:
        self.path = path
        self.info = info
        self.id: str = info.get('id') or f"memory-{uuid.uuid4().hex[:8]}"  # scratch names use it
        self.items: dict[int, dict[str, Any]] = {}
        self._file: IO[str] | None = None

    def part(self, n: int, target: str) -> str:
        """Scratch name for a cross-drive copy. Predictable, so recovery can find it."""
        return os.path.join(os.path.dirname(target), f"{PART_PREFIX}{self.id}-{n}.part")

    def mark(self, n: int, state: str, sync: bool = False, **fields: Any) -> None:
        self.items.setdefault(n, {}).update(fields, s=state)
        self._append([{'n': n, 's': state, **fields}], sync)

    def finish(self, n: int, state: str, target: str | None = None, sync: bool = False,
               **fields: Any) -> None:
        """Record an outcome. If the write fails, recovery works it out from the disk."""
        part = self.part(n, target) if target else ''
        if part and os.path.lexists(part):
            fields['part'] = part
        try:
            self.mark(n, state, sync, **fields)
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")

    def never_started(self, items: list[int]) -> None:
        """Record that a stopped run did not come to these items, in one write: there can be
        thousands. If it fails, recovery finds the files where they were."""
        for n in items:
            self.items[n]['s'] = 'failed'
        try:
            self._append([{'n': n, 's': 'failed'} for n in items], sync=True)
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")

    def _append(self, records: list[dict[str, Any]], sync: bool) -> None:
        if self.path is None:
            return
        if self._file is None:
            self._file = open(self.path, 'a', encoding='utf-8')
            self._file.write('\n')  # ends a line torn by a crash; blank lines are ignored
        self._file.write(''.join(json.dumps(r) + '\n' for r in records))
        self._file.flush()
        if sync:
            os.fsync(self._file.fileno())

    def close(self) -> None:
        """Never raises: the files have moved by now, and recovery can work without the last lines."""
        f, self._file = self._file, None
        if f is None:
            return
        try:
            f.flush()
            os.fsync(f.fileno())
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")
        try:
            f.close()  # tries to flush again, so it can fail again
        except OSError:
            pass

    def undoable(self) -> list[int]:
        return [n for n, i in self.items.items() if i['s'] == 'moved' and os.path.lexists(i['dst'])]

    def made_dirs(self) -> list[str]:
        """Folders the run created, in the order it created them."""
        found: list[str] = []
        for n in sorted(self.items):
            made = self.items[n].get('made')
            if isinstance(made, list):
                # Only full paths: a damaged line must never point rmdir at the working folder.
                found += [d for d in made if isinstance(d, str) and os.path.isabs(d)]
        return list(dict.fromkeys(found))

    def made_at(self) -> dict[str, str]:
        """Where each folder the run created really led when it was made.

        A folder with no record here is never removed.
        """
        found: dict[str, str] = {}
        for item in self.items.values():
            made, real = item.get('made'), item.get('real')
            if isinstance(made, list) and isinstance(real, list) and len(made) == len(real):
                found.update((d, r) for d, r in zip(made, real)
                             if isinstance(d, str) and isinstance(r, str))
        return found


def start(folder: str, source: str, plan: list[dict[str, Any]]) -> Run:
    """Write the whole plan to disk. Raises OSError if that fails; then nothing may be moved."""
    os.makedirs(folder, exist_ok=True)
    names = _run_files(folder)
    number = int(names[-1].split('-')[0]) + 1 if names else 1
    run_id = f"{number:06d}-{uuid.uuid4().hex[:8]}"
    run = Run(os.path.join(folder, run_id + '.jsonl'), v=VERSION, id=run_id, folder=source,
              started=datetime.now().isoformat(timespec='seconds'))
    run.items = {n: {'s': 'plan', **p} for n, p in enumerate(plan)}
    try:
        run._append([run.info, *({'n': n, **i} for n, i in run.items.items())], sync=True)
        sync_folder(folder)
    except OSError:
        run.close()
        discard(os.path.join(folder, run_id + '.jsonl'))
        raise
    return run


def load_all(folder: str) -> list[Run]:
    """All runs, newest first, with interrupted items settled. Call with the job lock held.

    Drops runs that moved nothing, after removing the empty folders they made, and runs beyond
    KEEP_RUNS. Never drops an unsettled run: it may be the only thing that knows a scratch copy
    is the user's file.
    """
    runs: list[Run] = []
    kept = 0
    for name in reversed(_run_files(folder)):
        try:
            run = _load(os.path.join(folder, name))
        except (OSError, ValueError, KeyError, TypeError) as e:
            logger.error(f"Skipping unreadable undo journal {name}: {e}")
            continue
        _recover(run)
        states = {i['s'] for i in run.items.values()}
        settled = not states & {'plan', 'undoing'} and not any(i.get('part') for i in run.items.values())
        moved_nothing = settled and states <= {'failed'}
        if moved_nothing:
            # A crash between making a folder and the first move into it leaves the folder
            # empty, and this run is about to be forgotten. Nothing of the user's is in it.
            remove_empty_dirs(run.made_dirs(), run.made_at())
        if settled and kept >= KEEP_RUNS:
            discard(os.path.join(folder, name))
            continue
        if moved_nothing:
            discard(os.path.join(folder, name))  # nothing to undo or export
        else:
            kept += 1
        runs.append(run)
    return runs


def newest_undoable(runs: list[Run]) -> Run | None:
    return next((r for r in runs if r.undoable()), None)


def log_rows(run: Run) -> list[dict[str, Any]]:
    """The run in the shape of the CSV export."""
    return [
        {'time': i.get('time', ''), 'original_path': i['src'], 'new_path': i['dst'],
         'category': i.get('category', ''), 'dry_run': False}
        for i in run.items.values() if i['s'] not in ('plan', 'failed')
    ]


def has_runs(folder: str) -> bool:
    """True when folder holds the record of a run. Only its names are looked at. The folder
    alone proves nothing: the app makes it the first time it asks what Undo would do."""
    try:
        return bool(_run_files(folder))
    except OSError:
        return False


def _run_files(folder: str) -> list[str]:
    try:
        return sorted(f for f in os.listdir(folder)
                      if f.endswith('.jsonl') and f.split('-')[0].isdigit())
    except FileNotFoundError:
        return []


def _load(path: str) -> Run:
    run: Run | None = None
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            try:
                rec = json.loads(line)
            except ValueError:
                continue  # blank, or torn by a crash
            if run is None:
                if rec['v'] != VERSION:
                    raise ValueError(f"unknown journal version {rec['v']}")
                run = Run(path, **rec)
            else:
                run.items.setdefault(rec.pop('n'), {}).update(rec)
    if run is None:
        raise ValueError("no header")
    run.items = {n: i for n, i in run.items.items() if {'s', 'src', 'dst'} <= i.keys()}
    return run


def _recover(run: Run) -> None:
    for n, i in run.items.items():
        if i.get('part'):
            discard(i['part'])
            if not os.path.lexists(i['part']):
                run.finish(n, i['s'], part=None)
        if i['s'] == 'plan':
            src, key, yes, no = i['src'], 'dst', 'moved', 'failed'
        elif i['s'] == 'undoing':
            src, key, yes, no = i['dst'], 'to', 'undone', 'moved'
        else:
            continue
        dst = i[key]
        try:
            try:
                happened = _settle(src, dst, run.part(n, dst), bool(i.get('copied')))
            except FileExistsError:
                # The scratch copy is the only copy and its name is taken. A hidden file is as
                # good as lost to the user, so give it a free name now. Record that first.
                dst = _numbered(dst)
                run.mark(n, i['s'], sync=True, **{key: dst})
                happened = _settle(src, dst, run.part(n, dst), True)
        except OSError as e:
            logger.error(f"Could not check {dst}: {e}")
            continue
        if happened is not None:
            run.finish(n, yes if happened else no, dst)
    run.close()


def _numbered(path: str) -> str:
    root, ext = os.path.splitext(path)
    n = 1
    while os.path.lexists(f"{root}_{n}{ext}"):
        n += 1
    return f"{root}_{n}{ext}"


def _settle(src: str, dst: str, part: str, copied: bool) -> bool | None:
    """Did an interrupted move happen? None means the drive is not there to ask."""
    if not copied:
        discard(part)
    if os.path.lexists(src):
        if os.lstat(src).st_size > 0:
            discard_claim(dst)
        return False
    if copied and os.path.lexists(part):
        # Power loss: the source delete reached the disk but this rename did not.
        # Raises FileExistsError if the name is taken now.
        rename_exclusive(part, dst)
        return True
    if os.path.lexists(dst):
        return True
    return False if os.path.isdir(os.path.dirname(dst)) else None


@contextmanager
def job_lock(folder: str, wait: float = 0) -> Iterator[None]:
    """One run or undo at a time across threads and processes. The system frees it on a crash."""
    os.makedirs(folder, exist_ok=True)
    deadline = time.monotonic() + wait
    with open(os.path.join(folder, 'lock'), 'a+b') as f:
        while not _try_lock(f):
            if time.monotonic() >= deadline:
                raise Busy()
            time.sleep(0.05)
        try:
            yield
        finally:
            _unlock(f)


if sys.platform == 'win32':
    import msvcrt

    def _try_lock(f: IO[bytes]) -> bool:
        f.seek(0)
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            return True
        except OSError:
            return False

    def _unlock(f: IO[bytes]) -> None:
        f.seek(0)
        msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)
else:
    import fcntl

    def _try_lock(f: IO[bytes]) -> bool:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def _unlock(f: IO[bytes]) -> None:
        fcntl.flock(f, fcntl.LOCK_UN)
