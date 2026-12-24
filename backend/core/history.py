"""What the run records tell about the files that moved: where each one is now, and which files
moved under a name.

Nothing here is kept: every answer is read from the records, and the disk is looked at only for the
files an answer is about, each with an lstat. Call with runs from journal.load_all, newest first.
"""

from __future__ import annotations

import os
import re
import unicodedata
from collections.abc import Collection, Iterator, Sequence
from dataclasses import dataclass, field
from typing import Any

from .journal import Run, file_id, path_key
from .mover import discard

# A search counts the files it finds up to here. A name such as 'IMG' can be in every run, and
# nobody reads through more.
COUNT_LIMIT = 1000


# An item of a run, by its number: the run, the number and what the record says about it.
Item = tuple[Run, int, dict[str, Any]]


@dataclass
class Place:
    """Where a file of a run is now, as far as the records prove it."""
    path: str
    id: list[int] | None  # journal.file_id when it came there, or None from an earlier version
    first: Run  # the run whose file it is
    run: Run  # the run that brought it to path
    via: list[tuple[Run, int]] = field(default_factory=list)  # the later items that moved it on
    # The later run that moved a file from there which cannot be proven to be this one, such as
    # one that was edited in between. Where the file is now is not known then.
    later: Run | None = None
    # A later run put another file at this name, so this one had left it.
    left: bool = False


def _text(path: str) -> str:
    """A path as a reply can carry it: a name on disk can hold half a character, which JSON sent
    as UTF-8 cannot. Undo takes the number of an item, so nothing is looked up by this."""
    return path.encode('utf-8', 'replace').decode('utf-8')


def name_of(run: Run | None) -> dict[str, str] | None:
    """Which run, for a reply."""
    return None if run is None else {'run_id': run.id, 'started': str(run.info.get('started', ''))}


class History:
    def __init__(self, runs: Sequence[Run]) -> None:
        self.runs = list(runs)
        self._links: dict[str, dict[str, bool]] = {}  # the folders looked at for each run

    # --- Where a file is now ---

    def trace(self, items: Sequence[Item]) -> list[Place]:
        """Where the file of each of these items is now, followed through every later run.

        A later run moved this file on when it took it from the place the file was in, and the
        file it took there had the same number, size and time of change. One pass over the
        records, however many items there are.
        """
        order = {run.id: at for at, run in enumerate(self.runs)}
        places: list[Place] = []
        starting: dict[int, list[Place]] = {}
        for run, _, item in items:
            place = Place(_ends_at(item), item.get('id', item.get('was')), run, run)
            places.append(place)
            starting.setdefault(order[run.id], []).append(place)
        at_path: dict[str, list[Place]] = {}  # the files that are followed, by where they are
        for at in range(max(starting, default=-1), -1, -1):  # the oldest run first
            if at_path and self.runs[at].tally.total:
                self._follow(self.runs[at], at_path)
            for place in starting.get(at, ()):
                at_path.setdefault(path_key(place.path), []).append(place)
        return places

    @staticmethod
    def _follow(run: Run, at_path: dict[str, list[Place]]) -> None:
        for n, item in sorted(run.touching(at_path.keys()).items()):
            state = item['s']
            if state in ('failed', 'plan'):
                continue
            src, dst, end = path_key(item['src']), path_key(item['dst']), path_key(_ends_at(item))
            for place in at_path.get(dst, ()):
                place.left = True  # a run never replaces a file, so the name was free
            if state == 'undone' and end != src:
                for place in at_path.get(end, ()):
                    place.left = True  # and neither does Undo
            staying = []
            for place in at_path.pop(src, ()):
                if place.id is not None and place.id == item.get('was'):
                    place.left = False
                    place.run = run
                    if state in ('moved', 'undone'):
                        place.path, place.id = _ends_at(item), item.get('id', item['was'])
                        if state == 'moved':
                            place.via.append((run, n))
                        at_path.setdefault(end, []).append(place)
                    else:
                        place.later = run
                elif state == 'undone' and end == src:
                    staying.append(place)  # whatever it took is back
                else:
                    place.later = run
            if staying:
                at_path.setdefault(src, []).extend(staying)

    def behind_link(self, place: Place, *paths: str) -> bool:
        """True when a link was put on the way to one of these paths since the run, or on the
        way to the file, unless it still leads to this very file (Run.out_of_reach)."""
        return (any(run.out_of_reach(place.path, place.id, self._seen(run))
                    for run in {place.run, place.first})
                or any(self._new_link(place.first, path) for path in paths))

    def look_again(self) -> None:
        """Forget which folders were links, so that the next answers are of now."""
        self._links.clear()

    def _new_link(self, run: Run, path: str) -> bool:
        return run.new_link(os.path.dirname(path), self._seen(run))

    def _seen(self, run: Run) -> dict[str, bool]:
        return self._links.setdefault(run.id, {})

    def is_there(self, place: Place) -> bool:
        """Whether the file is at its place, by an lstat. Only when no link is on the way."""
        if place.left:
            found = file_id(place.path)
            return found is not None and found == place.id
        return os.path.lexists(place.path)

    def can_go_back(self, run: Run) -> list[int]:
        """The items of this run that Undo would put back now."""
        moved = [n for n, item in run.items.items() if item['s'] == 'moved']
        places = self.trace([(run, n, run.items[n]) for n in moved])
        return [n for n, place in zip(moved, places)
                if place.later is None and not self.behind_link(place, run.items[n]['src'])
                and self.is_there(place)]

    def newest(self) -> tuple[Run, int] | None:
        """The latest run that Undo can put files back of, and how many."""
        names: dict[str, set[str]] = {}
        for run in self.runs:
            # A run whose files later runs moved on comes after those, which have them now.
            if run.tally.moved and run.has_files(names) and (count := len(self.can_go_back(run))):
                return run, count
        return None

    # --- What a reply says ---

    def describe(self, items: Sequence[Item]) -> list[dict[str, Any]]:
        """Each of these items as a row: what moved, where it was and where it is now."""
        rows: list[dict[str, Any]] = []
        unsure: list[int] = []  # the rows whose file is not certain to be where this run left it
        for run, n, item in items:
            path = _ends_at(item)
            back = item['s'] == 'undone'
            here = None if self._new_link(run, path) else file_id(path)
            known = item.get('id', item.get('was'))
            if here is None or here != known:
                unsure.append(len(rows))
            rows.append({
                'run_id': run.id, 'item': n, 'started': str(run.info.get('started', '')),
                'name': _text(os.path.basename(item['src'])), 'was': _text(item['src']), 'now': _text(path),
                'category': item.get('category', ''), 'state': 'back' if back else 'moved',
                'put_back': item.get('back') if back else None, 'later_run': None,
            })
        for at, place in zip(unsure, self.trace([items[at] for at in unsure])):
            row = rows[at]
            if place.later is not None:
                row.update(state='moved_again', now=None, later_run=name_of(place.later))
                continue
            row['now'] = _text(place.path)
            if place.run is not place.first:
                row['later_run'] = name_of(place.run)
                if row['state'] == 'back':
                    row['state'] = 'moved_again'
            if self.behind_link(place) or not self.is_there(place):
                row['state'] = 'missing'
        for row, (_, _, item) in zip(rows, items):
            if item['s'] not in ('moved', 'undone'):
                # Undo did not find it, or its drive is not connected. It says where the file had
                # been, also when a later run took another one from there.
                row.update(state='missing', now=row['now'] or _text(_ends_at(item)))
        return rows

    # --- Search ---

    def search(self, query: str, offset: int, limit: int) -> tuple[list[Item], int, bool]:
        """The items whose old or new name holds query, newest run first: this page of them, how
        many there are, and whether there are more than it counted."""
        enough = max(COUNT_LIMIT, offset + limit)
        page: list[Item] = []
        count = 0
        for run in self.runs:
            for n, item in _named(run, query):
                if count == enough:
                    return page, count, True
                if offset <= count < offset + limit:
                    page.append((run, n, item))
                count += 1
        return page, count, False


def _ends_at(item: dict[str, Any]) -> str:
    """Where this item left its file: where the run put it, or where Undo did."""
    return str(item.get('to') or item['src'] if item['s'] == 'undone' else item['dst'])


def moved_files(run: Run) -> list[int]:
    """The items that moved, also those that are back since."""
    return [n for n, item in sorted(run.items.items())
            if item['s'] in ('moved', 'undoing', 'undone', 'gone') and not item.get('during')]


def folders_of(run: Run) -> list[dict[str, Any]]:
    """The folders the run moved files to, most files first, as its receipt lists them."""
    found: dict[str, dict[str, Any]] = {}
    for n in moved_files(run):
        item = run.items[n]
        folder = os.path.dirname(item['dst'])
        row = found.setdefault(folder, {'folder': _text(folder), 'categories': [], 'files': 0})
        row['files'] += 1
        if item.get('category') and item['category'] not in row['categories']:
            row['categories'].append(item['category'])
    return sorted(found.values(), key=lambda row: -row['files'])


def summary(run: Run) -> dict[str, Any]:
    """The run as a list of runs shows it, from the counts of its record alone."""
    tally = run.tally
    return {
        'id': run.id, 'started': str(run.info.get('started', '')),
        'folder': _text(str(run.info.get('folder', ''))), 'moved': tally.total,
        'can_go_back': tally.moved, 'back': tally.back, 'gone': tally.gone,
        'stayed': tally.stayed, 'put_back': tally.back_at,
    }


def forget(runs: Collection[Run]) -> int:
    """Delete the records of these runs, and nothing else. Returns how many are gone.

    One that is not settled stays: it may be the only thing that knows where a file is that was
    on its way when the power went, on a drive that is not connected now.
    """
    gone = 0
    for run in runs:
        if run.path is not None and run.settled():
            discard(run.path)
            gone += not os.path.lexists(run.path)
    return gone


def _fold(name: str) -> str:
    # macOS can spell 'é' as two characters
    return unicodedata.normalize('NFC', name).lower()


def _named(run: Run, query: str) -> Iterator[tuple[int, dict[str, Any]]]:
    """The items whose old or new name holds query, in order."""
    wanted = _fold(query)
    for n, item in sorted(_maybe_named(run, wanted).items()):
        if item['s'] in ('moved', 'undoing', 'undone', 'gone') and any(
                wanted in _fold(os.path.basename(item[k])) for k in ('src', 'dst', 'to') if item.get(k)):
            yield n, item


# Letters and signs that JSON writes as they are.
_PLAIN = re.compile(r'[ !#-.0-\[\]-~]+')


def _maybe_named(run: Run, wanted: str) -> dict[int, dict[str, Any]]:
    """Every item whose names hold wanted, and maybe some more. Reading the JSON of every record
    takes seconds once there are hundreds of large runs, so this looks for the longest part of
    wanted that JSON writes as it is, and reads only the items of the lines that hold it."""
    parts: list[str] = _PLAIN.findall(wanted)
    # Without such a part, the name has a character that JSON writes as \u and its number.
    part = max(parts, key=len).encode() if parts else b'\\u'
    lines = run.lines()
    numbers = set()
    for line in lines:
        low = line.lower()
        at = low.find(part)
        while at >= 0:
            # Only in a name: 'downloads' is in the folder of nearly every file
            rest = low[at:low.find(b'"', at)]
            if not parts or not (b'/' in rest or (os.name == 'nt' and b'\\\\' in rest)):
                number = low[6:low.find(b',')]
                if number.isdigit():
                    numbers.add(int(number))
                break
            at = low.find(part, at + 1)
    return run.pick(lines, numbers) if numbers else {}
