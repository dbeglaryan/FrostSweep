"""Durable record of every run, so Undo survives a crash, a restart and a failed undo.

One JSON-lines file per run. The first line describes the run. Every other line is
{"n": item number, "s": state, ...}; for each item the last line wins.

  plan     about to move src to dst (all plan lines reach the disk before the first move)
           set=number: files with one number are kept together. Stop never splits them
           copied=true: a complete cross-drive copy exists, src may be deleted once it has its
           name. orig and copy: what tells the file it was made of, and this copy, from any
           other file (_marks)
           made=[...]: folders about to be created for this item, outermost first
           real=[...]: where each of them really leads, links resolved
  moved    the file is at dst
  failed   nothing moved, also because the run was stopped before it came to this item
           why=sentence: the reason, for the exported log
  undoing  about to move dst back to "to"
           at=path: where the file was, when a later run or its Undo had moved it on from dst
           via=[[run, item], ...]: the items of those later runs, which this puts back too
  undone   the file is back at "to". back=time: when Undo did it. during=true: the run itself
           put it back, because a file kept together with it could not move
  gone     the file was no longer at dst when undo ran

"part" on a finished item is a scratch copy that could not be deleted yet. "was" tells a file
from others that had its name (file_id), as it was before the run, and "id" the same after the
last move, when that changed it. "drive" tells the drive it was moved to from another one that
gets the same letter later (drive_at).

An item number of -1 is about the run itself: "stayed" is how many files it left where they
were, and "sum" counts its items. "sum" is only written when nothing is left to settle, and it
counts only as the last line of the file: then the runs can be listed without reading them.

Undo removes the "made" folders that are empty, also after a restart. So does recovery
for a run that moved nothing, because a crash can stop a run between the two steps. A
folder that no longer leads to its "real" location is reached through a link put in later,
so it stays.
"""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import time
import unicodedata
import uuid
from collections.abc import Collection, Iterable, Iterator, Sequence
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import datetime
from typing import IO, Any

from .mover import (
    PART_PREFIX, discard, discard_claim, is_here, remove_empty_dirs, rename_exclusive, sync_folder,
)
from .safety import is_link, reserved_part

logger = logging.getLogger(__name__)

VERSION = 1
KEEP_RUNS = 500
NOT_REACHED = "Not moved, because the run was stopped first"
ABOUT_RUN = -1  # the item number of a line about the run itself
_PLACES = ('src', 'dst', 'to', 'at')  # the fields of an item that hold where its file was put
_TAIL = 1024  # bytes. The line with the counts is far shorter


class Busy(Exception):
    """Another run or undo is active, in this process or another one."""


@dataclass(frozen=True)
class Tally:
    """How many files of a run are where, as its record knows."""
    moved: int  # where the run put them, so Undo can put them back
    back: int
    gone: int  # Undo did not find them any more
    stayed: int | None = None  # what the run left where it was, if its record says so
    back_at: str | None = None  # when Undo last put one back, if its record says so

    @property
    def total(self) -> int:
        """How many files the run moved in all."""
        return self.moved + self.back + self.gone


class Run:
    """One run. With path None it lives in memory only.

    A run from the disk reads its items when they are first asked for, as there can be hundreds
    of runs with thousands of files each. tally and peeks (touching, lines) do without."""

    def __init__(self, path: str | None = None, **info: Any) -> None:
        self.path = path
        self.info = info
        self.id: str = info.get('id') or f"memory-{uuid.uuid4().hex[:8]}"  # scratch names use it
        self._items: dict[int, dict[str, Any]] | None = {}
        self.about: dict[str, Any] = {}  # what the lines about the run itself say
        self._tally: Tally | None = None  # from the last line of the file
        self._file: IO[str] | None = None
        self.owed = False  # Undo put files back and has not told the later runs yet (settle)

    @property
    def items(self) -> dict[int, dict[str, Any]]:
        if self._items is None:
            self._items = self._read()
        return self._items

    @items.setter
    def items(self, items: dict[int, dict[str, Any]]) -> None:
        self._items = items

    def _read(self) -> dict[int, dict[str, Any]]:
        found = _merged(_records(self.lines()))
        self.about = found.pop(ABOUT_RUN, {})
        return found

    @property
    def tally(self) -> Tally:
        if self._items is None and self._tally is not None:
            return self._tally
        states = {'moved': 0, 'undone': 0, 'gone': 0}
        back_at: str | None = None
        for item in self.items.values():
            state = 'moved' if item['s'] == 'undoing' else item['s']
            if state in states and not item.get('during'):
                states[state] += 1
            if isinstance(item.get('back'), str) and item['s'] == 'undone':
                back_at = max(back_at or '', item['back'])
        stayed = self.about.get('stayed')
        return Tally(states['moved'], states['undone'], states['gone'],
                     stayed if isinstance(stayed, int) else None, back_at)

    def settled(self) -> bool:
        """True when recovery has nothing to do for this run."""
        if self._items is None and self._tally is not None:
            return True
        return not self.owed and not any(
            i['s'] in ('plan', 'undoing') or i.get('part') for i in self.items.values())

    def lines(self) -> list[bytes]:
        assert self.path is not None
        with open(self.path, 'rb') as f:
            return [line for line in f.read().splitlines() if line]

    def pick(self, lines: list[bytes], numbers: Collection[int]) -> dict[int, dict[str, Any]]:
        """These items only, from the lines of the file."""
        wanted = {b'%d' % n for n in numbers}
        # Every line a run writes starts with its item number. One that does not is read in full.
        return {n: i for n, i in _merged(_records([
            line for line in lines
            if not line.startswith(_NUMBERED) or line[6:line.find(b',')] in wanted
        ])).items() if n in numbers}

    def touching(self, keys: Collection[str]) -> dict[int, dict[str, Any]]:
        """The items that moved a file from or to one of these paths (path_key), also back."""
        if not keys:
            return {}
        if self._items is not None:
            return {n: i for n, i in self.items.items()
                    if any(path_key(i[k]) in keys for k in _PLACES if isinstance(i.get(k), str))}
        # Only the items that name one of the paths are read, as JSON is slow with hundreds of
        # large records. What is compared first can let a few others through, never too few.
        assert self.path is not None
        with open(self.path, 'rb') as f:
            data = _plain(f.read())
        wanted = {_plain(json.dumps(k)[1:-1].encode()) for k in keys}
        if wanted.isdisjoint(_PATHS.findall(data)):
            return {}
        numbers = set()
        for line in data.splitlines():
            if not wanted.isdisjoint(_PATHS.findall(line)):
                number = line[6:line.find(b',')]
                if line.startswith(_NUMBERED) and number.isdigit():
                    numbers.add(int(number))
        return {n: i for n, i in self.pick(self.lines(), numbers).items()
                if any(path_key(i[k]) in keys for k in _PLACES if isinstance(i.get(k), str))}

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

    def note(self, **fields: Any) -> None:
        """Record something about the run itself. Nothing depends on it."""
        self.about.update(fields)
        try:
            self._append([{'n': ABOUT_RUN, **fields}], sync=False)
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")

    def never_started(self, items: list[int], why: str) -> None:
        """Record that a stopped run did not come to these items, in one write: there can be
        thousands. If it fails, recovery finds the files where they were."""
        for n in items:
            self.items[n].update(s='failed', why=why)
        try:
            self._append([{'n': n, 's': 'failed', 'why': why} for n in items], sync=True)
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
            if self.settled() and self.tally.total:
                f.write(json.dumps({'n': ABOUT_RUN, 'sum': asdict(self.tally)}) + '\n')
            f.flush()
            os.fsync(f.fileno())
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")
        try:
            f.close()  # tries to flush again, so it can fail again
        except OSError:
            pass

    def sum_up(self) -> None:
        """Write the counts at the end of the file, for a record that does not have them yet."""
        if self.path is None or not self.settled() or not self.tally.total:
            return
        try:
            self._append([], sync=False)
        except OSError as e:
            logger.error(f"Undo journal write failed: {e}")
        self.close()

    def undoable(self) -> list[int]:
        """The items whose file is where the run put it."""
        links: dict[str, bool] = {}
        return [n for n, i in self.items.items() if i['s'] == 'moved'
                and not self.out_of_reach(i['dst'], i.get('id', i.get('was')), links)
                and os.path.lexists(i['dst'])]

    def has_files(self, names: dict[str, set[str]]) -> bool:
        """Whether any file is where the run put it. names keeps what is in each folder, so that
        many runs into the same folders look there once, not once for each file."""
        links: dict[str, bool] = {}
        here: dict[str, set[str] | None] = {}  # None: behind a new link, so each file is checked
        # Read for this only: a look through hundreds of runs must not keep them all in memory.
        items = self._items if self._items is not None else self._read()
        for item in items.values():
            if item['s'] != 'moved':
                continue
            path = item['dst']
            folder, name = os.path.split(path)
            if folder not in here:
                if self.new_link(folder, links):
                    here[folder] = None
                else:
                    if folder not in names:
                        names[folder] = _names_in(folder)
                    here[folder] = names[folder]
            found = here[folder]
            if found is None:
                if self.out_of_reach(path, item.get('id', item.get('was')), links):
                    continue
            elif not found or name not in found and _any_spelling(name) not in found and not reserved_part(path):
                continue
            if os.path.lexists(path):
                return True
        return False

    def new_link(self, folder: str, seen: dict[str, bool] | None = None) -> bool:
        """True when a link stands on the way to folder that was not there when the run started.

        Looks at each part from the top with an lstat, which never follows the link it finds.
        seen keeps the answers.
        """
        seen = {} if seen is None else seen
        for part in _with_parents(folder):
            if part not in seen:
                seen[part] = self._is_new_link(part)
            if seen[part]:
                return True
        return False

    def out_of_reach(self, path: str, known: list[int] | None, seen: dict[str, bool]) -> bool:
        """True when a new link on the way to path leads to something else than the file of
        that id (file_id). known is None when nothing tells the file apart.

        In the folder the run sorted, no look goes through such a link: an archive or a program
        may have put it there, and it can lead to another computer. Elsewhere the person may
        have moved a sorted folder to another drive and left a link in its place. Then the file
        behind it still is the one the run moved, and nothing but that file counts.
        """
        if not self.new_link(os.path.dirname(path), seen):
            return False
        return self._in_folder(path) or known is None or file_id(path) != known

    def _in_folder(self, path: str) -> bool:
        """Whether path is the folder the run sorted, or below it."""
        top = str(self.info.get('folder') or '')
        return bool(top) and (path_key(path) + os.sep).startswith(path_key(top).rstrip(os.sep) + os.sep)

    def _is_new_link(self, folder: str) -> bool:
        try:
            if not is_link(os.lstat(folder)):
                return False
        except (OSError, ValueError):
            return False  # nothing is there, so nothing leads elsewhere
        here, known = path_key(folder), self.info.get('links')
        if isinstance(known, list):
            return here not in {path_key(d) for d in known if isinstance(d, str)}
        # A record of an earlier version does not say which links there were. None was in the
        # folder it sorted, and the folders it made were folders.
        return self._in_folder(folder) or here in {path_key(d) for d in self.made_dirs()}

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
              started=now(), links=_links_on_the_way([source, *(p[k] for p in plan for k in ('src', 'dst'))]))
    run.items = {n: {'s': 'plan', **p} for n, p in enumerate(plan)}
    try:
        run._append([run.info, *({'n': n, **i} for n, i in run.items.items())], sync=True)
        sync_folder(folder)
    except OSError:
        run.close()
        discard(os.path.join(folder, run_id + '.jsonl'))
        raise
    return run


def now() -> str:
    return datetime.now().isoformat(timespec='seconds')


def path_key(path: str) -> str:
    """A path in the form two paths are compared in. It looks at nothing on the disk."""
    return os.path.normcase(path)


def file_id(path: str) -> list[int] | None:
    """What tells this file from another one that gets its name later, or None if nothing does.

    Its number on the drive, its size and when it was last changed. A move on one drive keeps
    all three, and a number alone can be given to a new file once the old one is deleted.
    """
    try:
        st = os.lstat(path)
    except (OSError, ValueError):
        return None
    return [st.st_ino, st.st_size, st.st_mtime_ns] if st.st_ino else None


def _marks(path: str) -> list[int] | None:
    """As file_id, but also where a drive numbers no files: then the number is 0, and only the
    size and the time tell. None when nothing is there or it cannot be read."""
    try:
        st = os.lstat(path)
    except (OSError, ValueError):
        return None
    return [st.st_ino, st.st_size, st.st_mtime_ns]


def copy_made(src: str, part: str) -> dict[str, Any]:
    """The fields for a complete copy of src at part, on another drive."""
    return {'copied': True, 'orig': _marks(src), 'copy': _marks(part)}


def drive_at(path: str) -> int | None:
    """The number of the drive that path is on, or would be on if it is not there. None where the
    number proves nothing: macOS and Linux can give a drive a new one each time it is connected.

    On Windows it is the serial number of the drive, here only the lower half of it, because
    Python before 3.12 knows no more.
    """
    if os.name != 'nt':
        return None
    while True:
        try:
            return os.lstat(path).st_dev & 0xFFFFFFFF
        except (OSError, ValueError):
            above = os.path.dirname(path)
            if above == path:
                return None
            path = above


def _any_spelling(name: str) -> str:
    """One form for names a system can take for the same: macOS lists 'é' as two characters."""
    return unicodedata.normalize('NFC', name).lower()


def _names_in(folder: str) -> set[str]:
    """The names in folder, also in the form that _any_spelling gives."""
    try:
        found = os.listdir(folder)
    except OSError:
        return set()
    return {*found, *map(_any_spelling, found)}


def changed_id(item: dict[str, Any], path: str) -> dict[str, Any]:
    """The fields for the file after a move to path: its new id, which only a move to another
    drive needs, and the drive it is on."""
    fields: dict[str, Any] = {}
    found, drive = file_id(path), drive_at(path)
    if found is not None and found != item.get('id', item.get('was')):
        fields['id'] = found
    if drive != item.get('drive'):
        fields['drive'] = drive
    return fields


def load_all(folder: str, broken: list[str] | None = None) -> list[Run]:
    """All runs, newest first, with interrupted items settled. Call with the job lock held.

    Drops runs that moved nothing, after removing the empty folders they made, and runs beyond
    KEEP_RUNS. Never drops an unsettled run: it may be the only thing that knows a scratch copy
    is the user's file. A record that cannot be read is left out and kept: broken gets its name.
    """
    runs: list[Run] = []
    checked: list[Run] = []
    kept = 0
    for name in reversed(_run_files(folder)):
        path = os.path.join(folder, name)
        try:
            run = _load(path)
            if run._tally is None:
                run.owed = True  # so that recovery writes no counts before settle below
                _recover(run)
                run.owed = False
        except (OSError, ValueError, KeyError, TypeError) as e:
            logger.error(f"Skipping unreadable undo journal {name}: {e}")
            if broken is not None:
                broken.append(name)
            continue
        settled = run.settled()
        moved_nothing = settled and run._tally is None and (
            {i['s'] for i in run.items.values()} <= {'failed'})
        if moved_nothing:
            # A crash between making a folder and the first move into it leaves the folder
            # empty, and this run is about to be forgotten. Nothing of the user's is in it.
            remove_empty_dirs(run.made_dirs(), run.made_at())
        if settled and kept >= KEEP_RUNS:
            discard(path)
            continue
        if moved_nothing:
            discard(path)  # nothing to undo or export
        else:
            kept += 1
            if run._tally is None:
                checked.append(run)
        runs.append(run)
    for run in checked:
        settle(run, runs)
        run.sum_up()
    return runs


def settle(run: Run, runs: Sequence[Run], only: Collection[int] | None = None) -> None:
    """Tell the other runs what Undo of this one did to their files. runs is newest first.

    A file that later runs had moved on goes back from where they put it, so it is no longer
    there for them either. And a file is only ever put back at a free name, so a file that
    another run put at that name has left it: without this, Undo of that run would take the one
    that is there now.

    Undo does this last, for the items it put back (only). The name of an item that went back
    earlier can be free again since, and hold a file of a newer run. load_all does it after a
    crash, for every item that is back: then only for the runs that were there at that time.
    """
    if run not in runs:
        return
    if only is not None:
        only = frozenset(only)  # asked for each item, and a run can have 100,000
    others = {r.id: r for r in runs}
    later = runs.index(run)
    brought = _brought_back(run, runs[later + 1:]) if only is None else set()
    touched: set[Run] = set()
    names: dict[str, str] = {}  # where files went back to, and when
    elsewhere: set[str] = set()  # the ones among them that are not the files' own names
    for number, item in run.items.items():
        if only is not None and number not in only:
            continue
        if item['s'] != 'undone' or not isinstance(item.get('back'), str):
            continue  # not by Undo, or by an earlier version, which undid only the latest run
        if number in brought:
            continue  # by Undo of an earlier run, whose file it is. That one settles its names
        to = item.get('to', item['src'])
        for run_id, n in item.get('via') or ():
            other = others.get(run_id)
            if other is not None and other.items.get(n, {}).get('s') == 'moved':
                other.finish(n, 'undone', to=to, back=item['back'], **changed_id(other.items[n], to))
                touched.add(other)
        names[path_key(to)] = item['back']
        if path_key(to) != path_key(item['src']):
            elsewhere.add(path_key(to))
    taken: set[str] = set()  # the names among them that a run took a file from since
    for at, other in enumerate(runs):
        if other is run:
            taken |= _taken_from(run.items)  # also this one, as far as the earlier runs go
        # A file an earlier run put where this one found it is most likely this very file.
        keys = names if at < later else elsewhere if at > later else {}
        if not keys or not other.tally.total:
            continue
        found = other.touching(keys)
        for n, item in found.items():
            back = names.get(path_key(item['dst']))
            # A file that a run took from there since is followed through the record of that run
            if (item['s'] == 'moved' and path_key(item['dst']) in keys and back is not None
                    and path_key(item['dst']) not in taken
                    and (only is not None or (
                        str(other.info.get('started', '')) <= back and not _holds_its_file(item)))):
                other.finish(n, 'gone')
                touched.add(other)
        taken |= _taken_from(found)
    run.owed = False
    for other in touched:
        other.close()


def _taken_from(items: dict[int, dict[str, Any]]) -> set[str]:
    """The names that these items took a file from, but for one that is back there."""
    return {path_key(i['src']) for i in items.values() if i['s'] not in ('plan', 'failed')
            and not (i['s'] == 'undone' and path_key(i.get('to', i['src'])) == path_key(i['src']))}


def _brought_back(run: Run, earlier: Sequence[Run]) -> set[int]:
    """The items of this run that went back with Undo of an earlier one, by the records of those."""
    keys = {path_key(i.get('to', i['src'])) for i in run.items.values() if i['s'] == 'undone'}
    return {n for other in earlier if keys and other.tally.back
            for i in other.touching(keys).values() if i['s'] == 'undone'
            for run_id, n in i.get('via') or () if run_id == run.id}


def _holds_its_file(item: dict[str, Any]) -> bool:
    """The file at dst is certainly the one this item moved there. Times are in whole seconds, so
    they cannot tell what came first within one."""
    found = file_id(item['dst'])
    return found is not None and found == item.get('id', item.get('was'))


def log_rows(run: Run) -> list[dict[str, Any]]:
    """The run in the shape of the CSV export: each file it was to move, and what came of it.

    state is 'moved', 'back' (Undo put it back, at the time put_back), 'gone' (Undo did not find
    it) or 'not_moved', for the reason why. Records of earlier versions give no reason. put_back_as
    is where Undo put a file whose old name was taken by then: another file is at original_path.
    """
    rows: list[dict[str, Any]] = []
    for i in run.items.values():
        if i['s'] == 'plan':
            continue  # on a drive that is not connected, so what came of it is not known
        # A file the run put back itself is one it did not move, though its name can be new.
        stayed = i['s'] == 'failed' or bool(i.get('during'))
        back = i['s'] == 'undone' and not stayed
        to = i.get('to', i['src'])
        rows.append({
            'time': i.get('time', ''), 'original_path': i['src'],
            'new_path': i['dst'] if not stayed else i.get('to', '') if i.get('during') else '',
            'category': i.get('category', ''), 'dry_run': False,
            'state': 'not_moved' if stayed else {'undone': 'back', 'gone': 'gone'}.get(i['s'], 'moved'),
            'put_back': i.get('back', '') if i['s'] == 'undone' else '',
            'why': i.get('why', '') if stayed else '',
            'put_back_as': to if back and path_key(to) != path_key(i['src']) else '',
        })
    return rows


def has_runs(folder: str) -> bool:
    """True when folder holds the record of a run. Only its names are looked at. The folder
    alone proves nothing: the app makes it the first time it asks what Undo would do."""
    try:
        return bool(_run_files(folder))
    except OSError:
        return False


def sorted_into(folder: str) -> Iterator[str]:
    """The folders that the runs recorded in folder moved files to, those of the newest run first.
    It changes nothing, and passes over a record that cannot be read."""
    try:
        names = _run_files(folder)
    except OSError:
        return
    for name in reversed(names):
        try:
            items = _load(os.path.join(folder, name)).items.values()
            found = dict.fromkeys(os.path.dirname(i['dst']) for i in items if i['s'] != 'failed')
        except (OSError, ValueError, KeyError, TypeError):
            continue
        yield from found


def _run_files(folder: str) -> list[str]:
    try:
        return sorted(f for f in os.listdir(folder)
                      if f.endswith('.jsonl') and f.split('-')[0].isdigit())
    except FileNotFoundError:
        return []


_NUMBERED = b'{"n": '
# A path in a line, still as JSON writes it.
_PATHS = re.compile(rb'"(?:src|dst|to|at)": "([^"\\]*(?:\\.[^"\\]*)*)"')
_ESCAPED = re.compile(rb'\\u[0-9a-f]{4}')


def _plain(data: bytes) -> bytes:
    """Paths as JSON writes them, so that two spellings Windows reads as one compare as equal: in
    lower case, and any other letter than a to z only as such a letter."""
    if os.name != 'nt':
        return data
    return _ESCAPED.sub(b'?', data.lower().replace(b'/', b'\\\\'))


def _records(lines: list[bytes]) -> list[Any]:
    """The JSON of these lines, without what is torn by a crash."""
    try:
        found = json.loads(b'[' + b','.join(lines) + b']')  # far faster than one by one
        if len(found) == len(lines):
            return list(found)
    except ValueError:
        pass
    records = []
    for line in lines:
        try:
            records.append(json.loads(line.decode('utf-8', 'replace')))
        except ValueError:
            continue
    return records


def _merged(records: Iterable[Any]) -> dict[int, dict[str, Any]]:
    """The items of these lines: for each one the last line wins."""
    items: dict[int, dict[str, Any]] = {}
    for record in records:
        if isinstance(record, dict) and isinstance(n := record.pop('n', None), int):
            items.setdefault(n, {}).update(record)
    return {n: i for n, i in items.items()
            if n == ABOUT_RUN or all(isinstance(i.get(k), str) for k in ('s', 'src', 'dst'))}


def _load(path: str) -> Run:
    """The run with what its first and last line say. Its items are read when asked for."""
    header: Any = None
    with open(path, 'rb') as f:
        for line in f:
            try:
                header = json.loads(line)
                break
            except ValueError:
                continue  # blank, or torn by a crash
        size = f.seek(0, os.SEEK_END)
        f.seek(max(0, size - _TAIL))
        tail = f.read()
    if header is None:
        raise ValueError("no header")
    if header['v'] != VERSION:
        raise ValueError(f"unknown journal version {header['v']}")
    run = Run(path, **header)
    run._items = None
    if tail.endswith(b'\n'):
        run._tally = _tally_of(tail[:-1].rpartition(b'\n')[2])
    return run


def _tally_of(line: bytes) -> Tally | None:
    try:
        return Tally(**json.loads(line)['sum'])
    except (ValueError, KeyError, TypeError):
        return None  # another line: something was written after the counts, or a crash came first


def _with_parents(folder: str) -> list[str]:
    """folder and every folder above it, from the top down."""
    parts = [os.path.normpath(folder)]
    while (above := os.path.dirname(parts[-1])) and above != parts[-1]:
        parts.append(above)
    return parts[::-1]


def _links_on_the_way(paths: Iterable[str]) -> list[str]:
    """The folders above these paths that are links now: the user's own, so Undo may use them."""
    found: dict[str, bool] = {}
    for folder in {os.path.dirname(p) for p in paths if p}:
        for part in _with_parents(folder):
            if part not in found:
                try:
                    found[part] = is_link(os.lstat(part))
                except (OSError, ValueError):
                    found[part] = False
    return [part for part, link in found.items() if link]


def _recover(run: Run) -> None:
    for n, i in run.items.items():
        if i.get('part'):
            # Only a name this run gives its scratch copies: a damaged record, or one from
            # elsewhere, must never have a file of the user deleted.
            own = {path_key(run.part(n, i[k])) for k in _PLACES if isinstance(i.get(k), str)}
            ours = isinstance(i['part'], str) and path_key(i['part']) in own
            if ours:
                discard(i['part'])
            else:
                logger.error(f"No scratch copy of run {run.id}, so it is left alone: {i['part']}")
            if not ours or not os.path.lexists(i['part']):
                run.finish(n, i['s'], part=None)
        if i['s'] == 'plan':
            src, key, yes, no = i['src'], 'dst', 'moved', 'failed'
        elif i['s'] == 'undoing':
            src, key, yes, no = i.get('at') or i['dst'], 'to', 'undone', 'moved'
        else:
            continue
        dst = i[key]
        try:
            try:
                happened = _settle(src, dst, run.part(n, dst), bool(i.get('copied')),
                                   i.get('orig') or i.get('id', i.get('was')), i.get('copy'))
            except FileExistsError:
                # The scratch copy is the only copy and its name is taken. A hidden file is as
                # good as lost to the user, so give it a free name now. Record that first.
                dst = _numbered(dst)
                run.mark(n, i['s'], sync=True, **{key: dst})
                happened = _settle(src, dst, run.part(n, dst), True,
                                   i.get('orig') or i.get('id', i.get('was')), i.get('copy'))
        except OSError as e:
            logger.error(f"Could not check {dst}: {e}")
            continue
        if happened is not None:
            done = {**changed_id(i, dst), **({'back': now()} if yes == 'undone' else {})} if happened else {}
            run.finish(n, yes if happened else no, dst, **done)
    run.close()


def _numbered(path: str) -> str:
    root, ext = os.path.splitext(path)
    n = 1
    while os.path.lexists(f"{root}_{n}{ext}"):
        n += 1
    return f"{root}_{n}{ext}"


def _settle(src: str, dst: str, part: str, copied: bool, orig: list[int] | None = None,
            copy: list[int] | None = None) -> bool | None:
    """Did an interrupted move happen? None means the drive is not there to ask. Raises OSError
    when the system does not say what is at one of these paths.

    orig tells the file that was at src, and copy the copy that this move made of it (_marks)."""
    if not copied:
        discard(part)
    if is_here(src):
        if not copied or orig is None or _marks(src) == orig:
            discard(part)
            if copied and copy and orig and _marks(dst) == copy:
                discard(dst)  # certainly our own copy, and the file itself is where it was
            elif os.lstat(src).st_size > 0:
                discard_claim(dst)
            return False
        # Another file has the name now, or this one was edited. So the copy may be all that is
        # left of the file that was moved, and it is kept.
        if not is_here(part):
            return _is_copy(dst, copy)
    if copied and is_here(part):
        # Power loss: the source delete reached the disk but this rename did not.
        # Raises FileExistsError if the name is taken now.
        rename_exclusive(part, dst)
        return True
    if is_here(dst):
        return True
    return False if os.path.isdir(os.path.dirname(dst)) else None


def _is_copy(path: str, copy: list[int] | None) -> bool:
    """Whether the file at path is this copy, also when it was edited or its drive numbers files
    anew. Good enough to say where a file is, never to delete one."""
    found = _marks(path)
    return bool(found and copy and (found[0] and found[0] == copy[0] or found[1:] == copy[1:]))


def is_back(item: dict[str, Any]) -> bool:
    """Whether the file of an Undo that was cut off is certainly back. It stays unsettled while
    the folder it came from cannot be read."""
    return bool(item['s'] == 'undoing' and item.get('copied') and item.get('copy')
                and _marks(item['to']) == item['copy'])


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
