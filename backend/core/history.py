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
from typing import Any, Literal

from .journal import NOT_REACHED, Run, drive_at, file_id, is_back, path_key
from .mover import discard, is_here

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
    drive: int | None = None  # journal.drive_at when it came there, if the record says so
    # The items of later runs that an Undo put back together with this file. What those say about
    # the name it is at is about this very file.
    returned: set[tuple[str, int]] = field(default_factory=set)
    # When an Undo last put the file where it is. What was done at that name before says nothing
    # about it: only one run or Undo is at work at a time.
    since: str = ''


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
            place = _starts_as(run, item)
            places.append(place)
            starting.setdefault(order[run.id], []).append(place)
        at_path: dict[str, list[Place]] = {}  # the files that are followed, by where they are
        for at in range(max(starting, default=-1), -1, -1):  # the oldest run first
            if at_path and self.runs[at].tally.total:
                self._follow(self.runs[at], at_path)
            for place in starting.get(at, ()):
                at_path.setdefault(path_key(place.path), []).append(place)
        return [self._found(place, run, item) for place, (run, _, item) in zip(places, items)]

    def _found(self, place: Place, run: Run, item: dict[str, Any]) -> Place:
        """The runs are followed in the order they started, and a file can have come back to a
        name by an Undo long after that. So before the file counts as moved on, a look at the last
        place the records prove, and then at where its own run left it: a file there with its
        number, size and time of change is this one."""
        own = _starts_as(run, item)
        if place.later is None and path_key(place.path) == path_key(own.path):
            return place
        for known in (place, own):
            if (known.id is not None and not self.behind_link(known)
                    and file_id(known.path) == known.id):
                known.later = None
                return known
        return place

    @staticmethod
    def _follow(run: Run, at_path: dict[str, list[Place]]) -> None:
        for n, item in sorted(run.touching(at_path.keys()).items()):
            state = item['s']
            if state in ('failed', 'plan'):
                continue
            src, dst, end = path_key(item['src']), path_key(item['dst']), path_key(_ends_at(item))
            began, back = str(run.info.get('started', '')), _put_back_at(item)
            for place in at_path.get(dst, ()):
                # A run never replaces a file, so the name was free, unless it was this very file
                # that it put there
                place.left = place.left or (began >= place.since and (run.id, n) not in place.returned)
            if state == 'undone' and end != src:
                for place in at_path.get(end, ()):
                    # and neither does Undo, with the same exception
                    if back >= place.since and (run.id, n) not in place.returned and (
                            place.id is None or place.id != item.get('id', item.get('was'))):
                        place.left = True
            staying = []
            for place in at_path.pop(src, ()):
                if place.id is not None and place.id == item.get('was'):
                    place.left = False
                    place.run = run
                    if state in ('moved', 'undone'):
                        place.path, place.id = _ends_at(item), item.get('id', item['was'])
                        place.drive = item.get('drive')
                        place.returned |= _returned_with(item)
                        place.since = max(place.since, back)
                        if state == 'moved':
                            place.via.append((run, n))
                        at_path.setdefault(end, []).append(place)
                    else:
                        place.later = run
                elif state == 'undone' and end == src:
                    staying.append(place)  # whatever it took is back
                    place.returned |= _returned_with(item)
                    place.since = max(place.since, back)
                elif began < place.since:
                    staying.append(place)  # the run was over before the file came back here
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

    def look(self, place: Place) -> Literal['there', 'gone', 'other_drive']:
        """Whether the file is at its place, by an lstat. Only when no link is on the way.

        'other_drive': another drive than the one it was moved to is there now, such as another
        USB stick with the same letter. The file is on the first one, so it is not gone. A copy
        of the whole drive counts as the drive: there the file has its size and time of change.
        Raises OSError when the system does not say, as for a folder that cannot be read now.
        """
        here = is_here(place.path)
        found = file_id(place.path) if here else None
        if place.drive is not None and drive_at(place.path) not in (None, place.drive) and (
                found is None or place.id is None or found[1:] != place.id[1:]):
            return 'other_drive'
        if place.left and (found is None or found != place.id):
            return 'gone'
        return 'there' if here else 'gone'

    def is_there(self, place: Place) -> bool:
        """The same as yes or no. Yes too when the system does not say: Undo then says why."""
        try:
            return self.look(place) == 'there'
        except OSError:
            return True

    def can_go_back(self, run: Run) -> list[int]:
        """The items of this run that Undo would put back now."""
        moved = [n for n, item in run.items.items() if item['s'] == 'moved']
        places = dict(zip(moved, self.trace([(run, n, run.items[n]) for n in moved])))
        held = self.held(run, places)
        return [n for n, place in places.items()
                if place.later is None and run.items[n].get('set') not in held
                and not self.behind_link(place, run.items[n]['src']) and self.is_there(place)]

    def held(self, run: Run, places: dict[int, Place]) -> dict[Any, int]:
        """The sets of files kept together that Undo of the whole run leaves where they are, each
        with an item of it that is out of reach."""
        found: dict[Any, int] = {}
        for n, place in places.items():
            if (together := run.items[n].get('set')) is not None and together not in found and (
                    place.later is not None or self.behind_link(place, run.items[n]['src'])):
                found[together] = n
        return found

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
        for at, place in zip(unsure, self.trace(self._put_back_on([items[at] for at in unsure]))):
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
                if is_back(item) and not self._new_link(run, item['to']):
                    row.update(state='back', now=_text(item['to']))
        return rows

    def _put_back_on(self, items: Sequence[Item]) -> list[Item]:
        """These items. For a file that Undo put back, and that Undo of an earlier run then took on
        from there, the item of that run instead: it knows where the file is. Undoing one run
        after the other, the newest first, does this."""
        order = {run.id: at for at, run in enumerate(self.runs)}
        last = list(items)
        starting: dict[int, list[int]] = {}
        for k, (run, _, item) in enumerate(items):
            if item['s'] == 'undone':
                starting.setdefault(order[run.id], []).append(k)
        at_path: dict[str, list[int]] = {}  # which of them are where
        for at in range(min(starting, default=len(self.runs)), len(self.runs)):  # newest first
            run = self.runs[at]
            for n, item in run.touching(at_path.keys()).items():
                key = path_key(item.get('at') or item['dst'])  # where that Undo took it from
                if item['s'] != 'undone' or item.get('during') or not at_path.get(key):
                    continue
                # By size and time of change: a move to another drive gives the file a new number
                same = [i[1:] for i in (item.get('was'), item.get('id')) if i]
                moved_on = [k for k in at_path[key]
                            if (known := last[k][2].get('id', last[k][2].get('was'))) and known[1:] in same]
                for k in moved_on:
                    at_path[key].remove(k)
                    last[k] = (run, n, item)
                    at_path.setdefault(path_key(_ends_at(item)), []).append(k)
            for k in starting.get(at, ()):
                at_path.setdefault(path_key(_ends_at(items[k][2])), []).append(k)
        return last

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


def _put_back_at(item: dict[str, Any]) -> str:
    """When Undo put this file back, or '' when it did not or the record does not say."""
    return str(item.get('back') or '') if item['s'] == 'undone' else ''


def _returned_with(item: dict[str, Any]) -> set[tuple[str, int]]:
    """The items of later runs that Undo put back together with this one."""
    return {(run_id, n) for run_id, n in item.get('via') or ()} if item['s'] == 'undone' else set()


def _starts_as(run: Run, item: dict[str, Any]) -> Place:
    """Where the run of this item left its file, before any later run is looked at."""
    return Place(_ends_at(item), item.get('id', item.get('was')), run, run, drive=item.get('drive'),
                 returned=_returned_with(item), since=_put_back_at(item))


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


def not_reached(run: Run) -> int:
    """How many files a Stop left before the run came to them, 0 when it was not stopped. It reads
    the items, so it is for one run and not for the list of them."""
    return sum(1 for item in run.items.values() if item['s'] == 'failed' and item.get('why') == NOT_REACHED)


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
    # Without such a part, the name has a character that JSON writes with a backslash: a letter as
    # \u and its number. On Windows a name can have no other, and every path has backslashes.
    part = max(parts, key=len).encode() if parts else b'\\u' if os.name == 'nt' else b'\\'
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
