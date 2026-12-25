"""File organization: planning, carrying out a plan, undo. Matching is the rule table's (rules)."""

from __future__ import annotations

import logging
import os
import re
import stat
import unicodedata
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any, Callable, Literal, NamedTuple

from . import duplicates, families, history, journal, origin, safety, sniff, syncroots
from .config import ConfigDict, destination_problems, link_problem
from .families import CUE, TWINS, Families, family_kind
from .jobs import UNWATCHED, Stopped, Watch
from .mover import (
    PART_PREFIX, explain, real_location, refuse_reserved, remove_empty_dirs, safe_move,
)
from .rules import How, Match, RuleTable, compile_rules, two_part_type
from .scanner import reason_code

logger = logging.getLogger(__name__)


class DestinationError(ValueError):
    """A saved destination is not safe to use, so nothing was moved."""


ProgressCallback = Callable[[int, int, str], None] | None

MAX_NAME_TRIES = 100

# What to do when a file of the same name is already there. Any other value is refused.
RENAME = "Rename"
SKIP_IDENTICAL = "Skip duplicates"

ALREADY_THERE = "Already in the right folder"
# A copy of a file that this very plan moves: nothing is at 'match' yet, so "Identical copy"
# would say too much. Both have the code 'identical'.
IDENTICAL_MOVES = "Identical to a file that this plan moves"
NAME_TAKEN = "Its new name was taken after the plan was made"
# Something was put in place of a folder after the scan or the plan looked at it.
LINK_ON_THE_WAY = "A folder on its way is now a link"
FOLDER_REPLACED = "The folder being sorted was replaced"
# Files kept together (families) share one suffix in a new name, so they still go together
# after the move. These say why such files stay, all of them, with the code 'family_no_name'.
NO_FREE_NAMES = "No free name for all the files kept together with it"
CUE_NAME_TAKEN = "Its name is taken there, and a cue sheet finds its disc only under its own name"
TWIN_NAMES = "Two of the files kept together with it differ only in capital letters or accents"
MOVED_AGAIN = "a later run moved it"
NOT_SETTLED = "an earlier Undo was cut off, and the folder it was in cannot be read now"
OTHER_DRIVE = "another drive is connected in place of the one it was moved to"
# A file of a family that moved, while another of its files could not, goes back.
PUT_BACK = "Moved, then put back, because a file kept together with it could not move"

# The sentence of each row that always reads the same, by the row's code. The sentence is for
# people and may be reworded; scripts and the UI tell rows apart by the code, which stays.
_SAYS = {
    'in_place': ALREADY_THERE,
    'identical': "Identical copy",
    'scratch_copy': "A scratch copy of FrostSweep",
    'gone': "No longer there",
    'changed': "Changed after the plan was made",
    'name_taken': NAME_TAKEN,
    'link_on_the_way': LINK_ON_THE_WAY,
    'folder_replaced': FOLDER_REPLACED,
    'stopped': journal.NOT_REACHED,
}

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
    'reserved name': "Name Windows cannot use",
    'unknown type': "Type in no category",
    'family': "Kept with a file it belongs with",
    'saved web page': "Saved web page, kept together with its folder",
    'saved web page folder': "Part of a saved web page, kept together with it",
}


def check_destinations(config: ConfigDict, folder: str = "") -> None:
    """Raise DestinationError, naming every category, if a saved destination is not safe to use.

    folder is the folder being sorted: no destination may go through a link inside it.
    """
    problems = destination_problems(config, folder)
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

    taken maps a promised path, in the form the file system compares it, to the next suffix
    to try for that name.
    """
    root, ext = os.path.splitext(base)
    key = safety.fold(os.path.normpath(os.path.join(folder, base)))
    n = taken.get(key, 0)
    while True:
        path = os.path.join(folder, f"{root}_{n}{ext}" if n else base)
        n += 1
        path_key = safety.fold(os.path.normpath(path))
        if path_key not in taken and not os.path.lexists(path):
            taken[path_key] = 1
            taken[key] = n
            return path


@dataclass(frozen=True)
class Unit:
    """The files of a plan that are kept together, such as a photo and its video: they go to
    one folder under names with one suffix, and the run moves all of them or none."""
    family: str  # the source of the file that leads, the same on each item of the family
    role: Literal['leader', 'follower']  # the file that leads, or one that moves with it
    kind: str  # what the family is: one of families.KINDS, such as 'live_photo'


@dataclass(frozen=True)
class PlanItem:
    source: str
    target: str
    category: str
    size: int
    mtime_ns: int
    renamed: bool  # the file's own name was taken there, so it gets a number
    # How the rule table matched the file (rules.Match), for the notes the plan shows. The
    # defaults suit a file matched by its plain extension. 'family': it goes with the file
    # that leads its family, in that file's category and folder, whatever its own type says.
    how: How | Literal['family'] = 'extension'
    suffix: str = ''
    subfolder: str = ''
    folder_renamed: bool = False
    compound: str | None = None  # the two-part type read as one, '.tar.gz' or '.tar.lz4'
    # The listed type the file's first bytes showed, when they decided its rule: '.pdf'.
    detected_type: str | None = None
    # Then also the type the file's own name gives, which no category lists: '.php' for
    # download.php, '' for invoice. None when the name decided.
    name_type: str | None = None
    # Where the drive of the target starts, 'D:' or '/Volumes/Backup', when it is another drive
    # than the file's own: the move copies the file, checks the copy, then removes it here.
    cross_drive: str | None = None
    # The family the file is kept together with, or None for a file on its own. A family's
    # items come one after the other in a plan, the leader first.
    unit: Unit | None = None
    # The service whose synced folder the move takes the file out of, such as 'OneDrive'. The
    # service then removes it from the cloud and from the user's other devices. None when no
    # synced folder holds it, or it stays inside the one that does.
    leaves_sync: str | None = None


@dataclass(frozen=True)
class PlanSkip:
    source: str
    reason: str
    match: str | None = None
    # Why, as a word that never changes. Keyword-only and required, so no row is made without
    # one; it comes last in the API's rows, after the fields older clients read.
    code: str = field(kw_only=True)


@dataclass(frozen=True)
class Plan:
    items: list[PlanItem]
    skipped: list[PlanSkip]
    folder_id: safety.EntryId | None = None  # the folder being sorted, as the scan listed it


def _entry_id(path: str) -> safety.EntryId | None:
    """What stands at path itself, never what a link there leads to. None if nothing does."""
    try:
        return safety.entry_id(os.lstat(path))
    except (OSError, ValueError):
        return None


def folder_replaced(folder: str, folder_id: safety.EntryId | None) -> bool:
    """True if something else now stands where folder stood when folder_id was taken.

    Then every look below it goes to wherever that leads. A folder that is gone is not
    replaced: nothing below it can be reached, so looking finds nothing.
    """
    if not folder or folder_id is None:
        return False
    now = _entry_id(folder)
    return now is not None and now != folder_id


def _way_changed(folder: str, folder_id: safety.EntryId | None, *paths: str) -> str | None:
    """The code of why a look at these folders would not see what the scan or the plan saw:
    'folder_replaced' or 'link_on_the_way'. None if it would.

    folder is the folder being sorted and folder_id what it was then. The scan enters no link
    and makes sure no folder on its way was swapped for one, but a link can take a folder's
    place at any time after that, and every look below it, by path, would go through the link:
    on Windows a link to \\\\host\\share makes Windows contact that computer. A few lstats, from
    folder down, which never follow the link they find. Folders outside folder are not looked
    at: a link there may be the user's own.
    """
    if not folder:
        return None
    if folder_replaced(folder, folder_id):
        return 'folder_replaced'
    if any(safety.link_below(folder, path) for path in paths):
        return 'link_on_the_way'
    return None


class ContentTypes:
    """The rule of each file for one request: the table's, unless no category lists the type in
    the file's name and its first bytes show a type one does (sniff.type_by_content).

    Each file is read at most once, so the leave-alone split, the scan's counts and the plan
    agree about it. A file whose name decides is never opened. folder is the folder being
    sorted and folder_id what it was when the scan listed it: no file is read through a link
    that has taken the place of a folder on its way since then, as no plan looks through one.
    job can stop the work before each read.
    """

    def __init__(self, table: RuleTable, folder: str = "",
                 folder_id: safety.EntryId | None = None, job: Watch = UNWATCHED) -> None:
        self.table = table
        self._job = job
        self._folder, self._folder_id = folder, folder_id
        self._ways: dict[str, str | None] = {}
        self._found: dict[str, str | None] = {}

    def match(self, path: str) -> Match:
        m = self.table.match(path)
        if m.listed:
            return m
        if path not in self._found:
            self._job.look(path)
            self._found[path] = self._read(path, m.suffix)
        found = self._found[path]
        # The type in the name is kept for the plan's note: download.php is not 'no type'.
        return m if found is None else self.table.by_content(found, m.suffix)

    def _read(self, path: str, suffix: str) -> str | None:
        if safety.reserved_part(path):
            return None  # before abspath, which would act on the name Windows makes of it
        parent = os.path.dirname(os.path.abspath(path))
        if parent not in self._ways:
            self._ways[parent] = _way_changed(self._folder, self._folder_id, parent)
        if self._ways[parent]:
            return None  # the plan leaves the file where it is and says why
        return sniff.type_by_content(path, suffix, self.table.suffixes)


def _drive_of(path: str) -> tuple[int, str] | None:
    """The device of the nearest folder at or above path that is there, and that folder, by
    lstat. A folder the run will make goes on the device of the one it is made in. None if
    that is a link, whose own device says nothing about where its files are, or if it cannot
    be looked at."""
    current = path
    while True:
        try:
            st = os.lstat(current)
        except (FileNotFoundError, NotADirectoryError):
            parent = os.path.dirname(current)
            if parent == current:
                return None  # a drive that is not there; the move fails and says so
            current = parent
            continue
        except (OSError, ValueError):
            return None
        return None if safety.is_link(st) else (st.st_dev, current)


def _drive_name(folder: str, device: int) -> str:
    """Where the drive that folder is on starts, as people know it: 'D:' or '\\\\server\\share'
    for a whole drive on Windows, else the folder it is reached at, such as '/Volumes/Backup'.

    Walks up with lstat while the device stays the same, and stops at a link: a junction or a
    folder Windows mounts a drive at is where that drive is reached, and never looked through.
    """
    top = folder
    while True:
        parent = os.path.dirname(top)
        if parent == top:
            break
        try:
            st = os.lstat(parent)
        except (OSError, ValueError):
            break
        if safety.is_link(st):
            top = parent
            break
        if st.st_dev != device:
            break
        top = parent
    drive, rest = os.path.splitdrive(top)
    return drive if drive and not rest.strip('\\/') else top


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
        self.path = path
        self.folder_id = _folder_id(path)
        self._entries: list[os.DirEntry[str]] = []
        try:
            with os.scandir(path) as entries:
                # By name, so that the plan is the same whatever order the system lists them in
                self._entries = sorted(entries, key=lambda entry: entry.name)
        except FileNotFoundError:
            pass  # made when the first file moves in
        self.taken = {_name_key(entry.name) for entry in self._entries}
        self._next: dict[str, int] = {}
        self._by_size: dict[int, list[str]] | None = None
        # The md5 of each file that has a copy among those here and those that may come here, as
        # duplicates.compare found it. A file with no copy, or that cannot be read, is not in it.
        self.md5s: dict[str, str] = {}
        self._first: dict[tuple[int, str], str] = {}
        self._drive: tuple[int, str] | None = None
        self._drive_looked = False
        self._drive_name: str | None = None

    def other_drive(self, device: int) -> str | None:
        """Where the drive of this folder starts, if it is not the drive with this device, so
        moving a file here copies it. None for the same drive, and when that cannot be told
        without looking through a link. Looked at once, by lstat, and named on first need."""
        if not self._drive_looked:
            self._drive_looked = True
            self._drive = _drive_of(self.path)
        if self._drive is None or self._drive[0] == device:
            return None
        if self._drive_name is None:
            self._drive_name = _drive_name(self._drive[1], self._drive[0])
        return self._drive_name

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

    def files_of_size(self, size: int, job: Watch = UNWATCHED) -> list[str]:
        """Files of this size that are here now, in the order of the listing.

        Only files the scan would move count. A link may lead to the only real copy, and
        reading a cloud-only file downloads it. The first call looks at each file here, and
        job can stop that.
        """
        if self._by_size is None:
            self._by_size = {}
            siblings = frozenset(entry.name.lower() for entry in self._entries)
            for entry in self._entries:
                job.check()
                try:
                    # On Windows this uses data the listing already returned, which is also
                    # the only place RECALL_ON_OPEN is reported. It describes a link itself.
                    st = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                # Opening a name Windows reads as another would read that other file.
                if (safety.is_link(st) or safety.is_reserved_name(entry.name)
                        or safety.file_skip_reason(entry.name, st, siblings)):
                    continue
                self._by_size.setdefault(st.st_size, []).append(entry.path)
        return self._by_size.get(size, [])

    def holds(self, path: str, size: int) -> None:
        """This file is here, or this plan sends it here. Call it for the files here now first,
        and then in the order of the plan."""
        md5 = self.md5s.get(path)
        if md5 is not None:
            self._first.setdefault((size, md5), path)

    def copy_of(self, path: str, size: int) -> str | None:
        """The first file this folder holds that has the same content as this one, or None."""
        md5 = self.md5s.get(path)
        return None if md5 is None else self._first.get((size, md5))


def left_alone_rows(entries: Iterable[dict[str, str]]) -> list[PlanSkip]:
    """The scan's list of what it left alone, as rows of the plan, each with the scan's code."""
    rows: list[PlanSkip] = []
    for entry in entries:
        reason = _LEFT_ALONE.get(entry['reason'], entry['reason'])
        if entry.get('detail'):
            reason = f"{reason} ({entry['detail']})"
        # A caller may pass a list made without FolderScan.skip, which has no code.
        code = entry.get('code') or reason_code(entry['reason'])
        rows.append(PlanSkip(entry['path'], reason, code=code))
    return rows


def plan_families(
    files: list[str],
    may_follow: Iterable[str] = (),
    folder: str = "",
    folder_id: safety.EntryId | None = None,
    listings: Mapping[str, list[tuple[str, bool]]] | None = None,
) -> Families:
    """The files of one plan that are kept together (families.find_families), found once.

    files are the files the plan may move, and may_follow the ones it left out that may still
    move with the file they belong with. folder is the folder being sorted, and folder_id what
    it was when the scan listed it. listings are the scan's own (FolderScan.listings): a folder
    is looked up there and never read again, and one below folder that the scan did not list
    counts as empty. Then the only folder read is the parent of folder, when folder is named
    like the folder of a saved web page. Without listings, a folder below folder is read only
    while the way to it is still as the scan saw it.
    """
    top = families.path_key(folder) if folder else None
    ways: dict[str, str | None] = {}

    def way_changed(path: str) -> bool:
        if path not in ways:
            ways[path] = _way_changed(folder, folder_id, path)
        return ways[path] is not None

    def list_dir(path: str) -> list[tuple[str, bool]]:
        key = families.path_key(path)
        if listings is not None and key in listings:
            return listings[key]
        if safety.reserved_part(path):
            return []  # before scandir, which would list the folder Windows reads it as
        if top is not None and families.within(key, top) and (
                listings is not None or way_changed(os.path.abspath(path))):
            return []  # the scan did not list it, or a link has taken a folder's place
        return families.list_dir(path)

    def size_of(path: str) -> int | None:
        # Asked only about a .mov beside a still: one lstat, never through a link, and only
        # while the way to it is as the scan saw it.
        if safety.reserved_part(path) or way_changed(os.path.dirname(os.path.abspath(path))):
            return None
        st = safety.file_stat(path)
        return None if st is None else st.st_size

    return families.find_families(files, may_follow, root=folder or None, list_dir=list_dir,
                                  size_of=size_of)


def _kept_row(source: str, other: str) -> PlanSkip:
    """The row of a file that stays because other, a file of its family, is not moving."""
    return PlanSkip(source, f"{_LEFT_ALONE['family']} ({os.path.basename(other)})",
                    code='family')


class _Spot(NamedTuple):
    """Where a file goes, before anything is handed out to it."""
    match: Match
    destination: str  # full path of the folder
    dest: _Destination


def build_plan(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
    left_alone: Iterable[dict[str, str]] = (),
    folder: str = "",
    folder_id: safety.EntryId | None = None,
    table: RuleTable | None = None,
    content: ContentTypes | None = None,
    families: Families | None = None,
    sync_roots: Iterable[syncroots.SyncRoot] = (),
    job: Watch = UNWATCHED,
) -> Plan:
    """Decide the fate of every file. Moves nothing.

    Every file ends up in items or in skipped, except one that is gone, or no longer a plain
    file, by now. left_alone is what the scan did not return, in the scan's own form; it is
    added to skipped, so the plan also lists those. folder is the folder being sorted: no
    destination may go through a link inside it. folder_id is what folder was when the scan
    listed it; without it, the plan takes what folder is now. Raises DestinationError first if
    a saved destination is not safe to use, and as soon as it meets a destination through such
    a link.

    table is the request's rule table, so the plan agrees with the leave-alone split made
    with it; without it one is built from config. categories is no longer needed, because the
    table keeps the settings' order itself. content is the request's ContentTypes, made with
    table: with it, a file whose name gives no listed type is matched by its first bytes too.
    Without it, only names decide and no file is read.

    families is what plan_families() found for these files. Each leader in files is planned
    with its followers, which may be files it does not list: all go to the leader's folder,
    under names with one suffix, or all stay. A follower in files is planned with its leader.
    Without it, each file is planned on its own.

    sync_roots are the folders a cloud service keeps in sync (syncroots.find_sync_roots). Each
    item whose move takes it out of one names that service in leaves_sync. Without them, no
    item does, and nothing is looked up.

    job hears which file the plan is at, and can stop it, by jobs.Stopped: there is no plan then.
    While files are compared, to leave copies behind, it hears how many of them are done.
    """
    if folder_id is None and folder:
        folder_id = _entry_id(folder)
    # One bad destination stops the whole run before it starts. But if something else now
    # stands where the folder being sorted stood, every check of a destination inside it would
    # look through that, so then none is made: every file becomes a row of skipped below.
    if not folder_replaced(folder, folder_id):
        check_destinations(config, folder)
    # One table per plan: each file is a few lookups, and a read only where its name says nothing.
    match_file = content.match if content is not None else (table or compile_rules(config)).match
    items: list[PlanItem] = []
    skipped: list[PlanSkip] = []
    destinations: dict[str, _Destination] = {}
    # By spelling: two spellings with one key below may still be two folders, one behind a link.
    link_checked: set[str] = set()
    ways: dict[str, str | None] = {}  # each source folder: why the scan's look no longer holds
    source_folders: dict[str, tuple[int, int] | str | None] = {}
    # What compare_ahead found out about each source: its look, and where it goes.
    looks_ahead: dict[str, os.stat_result | PlanSkip | None] = {}
    spots_ahead: dict[str, _Spot | PlanSkip] = {}
    promised: dict[str, str] = {}  # source to target, for the files this plan moves
    # One check for the plan, by folders: a plan's files share a few, and none is opened.
    leaves = syncroots.leaving_check(sync_roots)

    def look(fp: str, source: str) -> os.stat_result | PlanSkip | None:
        """The file's own lstat, or the row that keeps it where it is. None if it is gone, or
        no longer the plain file the scan found."""
        if source in looks_ahead:
            return looks_ahead[source]
        parent = os.path.dirname(source)
        if parent not in ways:
            # Before any look at the file: through a link put in place of a folder the scan
            # listed, it would see another place's file under this one's name.
            ways[parent] = _way_changed(folder, folder_id, parent)
        way = ways[parent]
        if way:
            return PlanSkip(source, _SAYS[way], code=way)
        try:
            st = os.lstat(fp)  # never through a link: one may have taken the file's place
        except FileNotFoundError:
            return None
        except OSError as e:
            return PlanSkip(source, f"Cannot be read: {e.strerror or e}", code='unreadable')
        if not stat.S_ISREG(st.st_mode) or safety.is_link(st):
            return None
        if os.path.basename(source).startswith(PART_PREFIX):
            return PlanSkip(source, _SAYS['scratch_copy'], code='scratch_copy')
        return st

    def place(fp: str, source: str, st: os.stat_result) -> _Spot | PlanSkip:
        """Where the file goes, or the row that keeps it where it is. Hands out nothing."""
        spot = spots_ahead[source] if source in spots_ahead else find_spot(fp, source, st)
        if isinstance(spot, PlanSkip):
            return spot
        match = spot.dest.copy_of(source, st.st_size)
        if match is None:
            return spot
        # A copy this plan moves is named where it will be, which is where to look for it.
        where = os.path.normpath(promised.get(match, match))
        says = IDENTICAL_MOVES if match in promised else _SAYS['identical']
        return PlanSkip(source, says, where, code='identical')

    def find_spot(fp: str, source: str, st: os.stat_result) -> _Spot | PlanSkip:
        """place, before the file is compared with those that go to the same folder."""
        m = match_file(fp)  # reads the first bytes only if the name gives no listed type
        destination, category = m.destination, m.category
        if destination is None:
            why = f"Category '{category}' has no destination folder"
            return PlanSkip(source, why, code='no_destination')
        # The plan shows where a file really goes, so it holds full paths only.
        destination = os.path.abspath(os.path.expanduser(destination))
        if destination not in link_checked:
            # Before anything looks at the folder, because that would follow such a link. This
            # also covers Other/<TYPE>, a folder per type that no saved destination names.
            problem = link_problem(folder, destination, category)
            if problem:
                raise DestinationError(problem)
            link_checked.add(destination)
        # Two spellings of one folder, as the file system compares them, share what it holds.
        key = safety.fold(os.path.normcase(destination))
        if key not in destinations:
            try:
                destinations[key] = _Destination(destination)
            except OSError as e:
                why = f"Its destination folder cannot be used: {e.strerror or e}"
                return PlanSkip(source, why, code='destination_unusable')
        dest = destinations[key]

        # Compared by device and file number, so case and links do not matter.
        parent = os.path.dirname(source)
        if parent not in source_folders:
            source_folders[parent] = _folder_id(parent)
        if dest.folder_id is not None and dest.folder_id == source_folders[parent]:
            return PlanSkip(source, _SAYS['in_place'], code='in_place')
        return _Spot(m, destination, dest)

    def may_open(path: str) -> bool:
        """Whether a file can still be read to compare it: a plain file on the disk, with no link
        put on its way. Asked right before each is opened, as reading them all takes a while.
        Called from several threads."""
        if safety.reserved_part(path) or _way_changed(folder, folder_id, os.path.dirname(path)):
            return False
        if os.path.islink(path):
            return False  # never a copy: it may lead to the only real file
        st = safety.file_stat(path)
        return st is not None and not safety.is_cloud_only(st)  # reading one downloads it

    def compare_ahead() -> None:
        """Find the files that have a copy where they go, before the first one is planned, so that
        several are read at a time. Only files that can have one are read: another file of the
        same size is there, or goes there too. Those already there are read only until each file
        that goes there has met its first copy, so a full destination costs little."""
        # The files that may go to one folder and have one size. Each is compared with the ones
        # before it, except the followers of a family: only the file that leads is compared.
        # Empty files are all equal, which says nothing, so they are never treated as copies.
        may_match: dict[tuple[_Destination, int], list[str]] = {}
        compared: set[tuple[_Destination, int]] = set()
        looked: dict[str, os.stat_result] = {}
        follows: set[str] = set()
        for fp in order:
            job.look(fp)
            members = [fp, *groups.get(fp, ())]
            if any(map(safety.reserved_part, members)):
                continue  # none of them moves, and this comes before any look, as below
            sources = [full(m) for m in members]
            try:
                looks = [look(m, source) for m, source in zip(members, sources)]
                looks_ahead.update(zip(sources, looks))
                lead = looks[0]
                if not isinstance(lead, os.stat_result) or any(
                        isinstance(found, PlanSkip) for found in looks):
                    continue
                spot = spots_ahead[sources[0]] = find_spot(fp, sources[0], lead)
            except (DestinationError, Stopped):
                raise
            except Exception:
                continue  # its row says why, once it is planned
            if isinstance(spot, PlanSkip):
                continue
            if lead.st_size > 0:
                compared.add((spot.dest, lead.st_size))
            follows.update(sources[1:])
            for source, st in zip(sources, looks):
                if isinstance(st, os.stat_result) and st.st_size > 0:
                    looked[source] = st
                    may_match.setdefault((spot.dest, st.st_size), []).append(source)

        shared: list[tuple[_Destination, int]] = []
        to_read: list[duplicates.Group] = []
        for (dest, size), sources in may_match.items():
            if (dest, size) not in compared:
                continue
            # Each of these is looked at when its turn to be read comes, and not all of them here,
            # where a slow drive would keep Stop waiting.
            here = dest.files_of_size(size, job)
            if len(here) + len(sources) > 1:
                shared.append((dest, size))
                to_read.append(duplicates.Group([[path] for path in sources], here, follows))
        found = duplicates.compare(to_read, looked, job, may_open)
        for (dest, size), result in zip(shared, found):
            dest.md5s.update((path, md5) for md5, same in result.copies for [path] in same)
            for path in dest.files_of_size(size):
                dest.holds(path, size)

    def item(fp: str, source: str, st: os.stat_result, spot: _Spot, name: str,
             unit: Unit | None = None) -> PlanItem:
        m = spot.match
        target = os.path.join(spot.destination, name)
        return PlanItem(
            source=source, target=target, category=m.category,
            size=st.st_size, mtime_ns=st.st_mtime_ns, renamed=name != os.path.basename(source),
            how=m.how, suffix=m.suffix, subfolder=m.subfolder,
            folder_renamed=m.folder_renamed, compound=two_part_type(fp, m),
            detected_type=m.suffix if m.how == 'content' else None, name_type=m.name_type,
            # The file's own lstat against the destination's: by device, which a move can
            # rename within and must copy across.
            cross_drive=spot.dest.other_drive(st.st_dev), unit=unit,
            leaves_sync=leaves(source, target),
        )

    def follower(source: str, st: os.stat_result, spot: _Spot, name: str,
                 unit: Unit) -> PlanItem:
        """An item that goes with its leader: into its folder, whatever its own type says."""
        m = spot.match
        target = os.path.join(spot.destination, name)
        return PlanItem(
            source=source, target=target, category=m.category,
            size=st.st_size, mtime_ns=st.st_mtime_ns, renamed=name != os.path.basename(source),
            how='family', suffix=os.path.splitext(source)[1].lower(), subfolder=m.subfolder,
            folder_renamed=m.folder_renamed,
            cross_drive=spot.dest.other_drive(st.st_dev), unit=unit,
            leaves_sync=leaves(source, target),
        )

    def promise(new: PlanItem, spot: _Spot) -> None:
        spot.dest.holds(new.source, new.size)  # a later file may be a copy of this one
        promised[new.source] = new.target
        items.append(new)

    def plan_one(fp: str, source: str) -> None:
        st = look(fp, source)
        if not isinstance(st, os.stat_result):
            if st is not None:
                skipped.append(st)
            return
        spot = place(fp, source, st)
        if isinstance(spot, PlanSkip):
            skipped.append(spot)
            return
        promise(item(fp, source, st, spot, spot.dest.reserve(os.path.basename(source))), spot)

    def full(fp: str) -> str:
        # Before abspath, which would act on the name Windows makes of an odd name: another
        # file's. normpath keeps the name as it is.
        if safety.reserved_part(fp):
            return os.path.normpath(os.path.join(os.getcwd(), fp))
        return os.path.abspath(fp)

    def plan_family(lead: str, followers: list[str], kept: Families) -> None:
        """Plan a leader and the files that go with it into its folder, or leave all of them
        where they are, each with a row. Nothing is handed out until every one has a place."""
        members = [lead, *followers]
        try:
            rows, made, spot = family_plan(lead, members, kept)
        except (DestinationError, Stopped):
            raise  # it stops the whole run, like a bad destination found before the loop
        except Exception as e:  # one odd file must not stop the plan, nor split its family
            logger.error(f"Error planning {lead}: {e}")
            why = f"Could not be planned: {explain(e)}"
            skipped.append(PlanSkip(full(lead), why, code='not_planned'))
            skipped.extend(_kept_row(full(fp), lead) for fp in followers)
            return
        skipped.extend(rows)
        if spot is not None:
            for new in made:
                spot.dest.taken.add(_name_key(os.path.basename(new.target)))
                promise(new, spot)  # a later file may be a copy of any of them

    def family_plan(
        lead: str, members: list[str], kept: Families,
    ) -> tuple[list[PlanSkip], list[PlanItem], _Spot | None]:
        """The rows and items of one family, and where it goes. Changes nothing."""
        looks: dict[str, os.stat_result | PlanSkip | None] = {}
        for fp in members:
            if safety.reserved_part(fp):
                looks[fp] = PlanSkip(full(fp), _LEFT_ALONE['reserved name'], code='reserved_name')
            else:
                looks[fp] = look(fp, full(fp))

        def stay(blocker: str, row: PlanSkip | None = None, same: bool = False) -> list[PlanSkip]:
            # A member that is gone has no row, as no file that is gone has one.
            rows: list[PlanSkip] = []
            for fp in members:
                found = looks[fp]
                if isinstance(found, PlanSkip):
                    rows.append(found)
                elif found is None:
                    continue
                elif fp == blocker and row is not None:
                    rows.append(row)
                elif same:  # in its folder already, with the file it goes with
                    rows.append(PlanSkip(full(fp), _SAYS['in_place'], code='in_place'))
                else:
                    rows.append(_kept_row(full(fp), blocker if fp == lead else lead))
            return rows

        lead_st = looks[lead]
        if not isinstance(lead_st, os.stat_result):
            return stay(lead), [], None  # its followers stay with it, also once it is gone
        stuck = next((fp for fp in members if isinstance(looks[fp], PlanSkip)), None)
        if stuck is not None:
            return stay(stuck), [], None
        source = full(lead)
        spot = place(lead, source, lead_st)
        if isinstance(spot, PlanSkip):
            return stay(lead, spot, same=spot.code == 'in_place'), [], None
        # A follower that is gone by now no longer holds its family back.
        moving: list[tuple[str, os.stat_result]] = []
        for fp in members[1:]:
            found = looks[fp]
            if isinstance(found, os.stat_result):
                moving.append((fp, found))
        if not moving:
            return [], [item(lead, source, lead_st, spot, spot.dest.reserve(
                os.path.basename(source)))], spot
        group = [lead, *(fp for fp, _ in moving)]
        taken = spot.dest.taken
        names = kept.names(group, lambda n: _name_key(n) in taken)
        if names is None:
            why = kept.why_unnamed(group)
            says = {TWINS: TWIN_NAMES, CUE: CUE_NAME_TAKEN}.get(why, NO_FREE_NAMES)
            return [PlanSkip(full(fp), says, code='family_no_name') for fp in group], [], None
        kind = family_kind(lead, group[1:])
        made = [item(lead, source, lead_st, spot, names[lead], Unit(source, 'leader', kind))]
        made += [follower(full(fp), st, spot, names[fp], Unit(source, 'follower', kind))
                 for fp, st in moving]
        return [], made, spot

    # Each leader brings its followers, so a follower is planned with it and not on its own.
    groups = families.groups() if families is not None else {}
    carried = {f for followers in groups.values() for f in followers}
    order = [fp for fp in _originals_first(files) if fp not in carried]
    if dup_strategy == SKIP_IDENTICAL:
        compare_ahead()
    for fp in order:
        job.look(fp)
        if fp in groups and families is not None:
            plan_family(fp, groups[fp], families)
            continue
        if safety.reserved_part(fp):
            # Before abspath, lstat or open, which would each act on the name Windows makes of
            # this one: another file's. normpath keeps the name as it is.
            odd = os.path.normpath(os.path.join(os.getcwd(), fp))
            skipped.append(PlanSkip(odd, _LEFT_ALONE['reserved name'], code='reserved_name'))
            continue
        source = os.path.abspath(fp)  # the journal needs full paths whatever the working folder is
        try:
            plan_one(fp, source)
        except (DestinationError, Stopped):
            raise  # it stops the whole run, like a bad destination found before the loop
        except Exception as e:  # one odd file or setting must not stop the plan
            logger.error(f"Error planning {fp}: {e}")
            why = f"Could not be planned: {explain(e)}"
            skipped.append(PlanSkip(source, why, code='not_planned'))
    return Plan(items, skipped + left_alone_rows(left_alone), folder_id)


# What browsers and file managers add to the name of a copy: "a (1)", "a - Copy", "a - Copy (2)",
# "a copy" and "a copy 2".
_COPY_MARK = re.compile(r'(?: \(\d+\)| - copy| copy(?: \d+)?)$', re.IGNORECASE)


def _originals_first(files: list[str]) -> list[str]:
    """The files in their order, but each copy after the file it is named after, if that is here
    too. When both hold the same, the first one planned moves and the other stays, and the one
    to move is report.pdf, not report (1).pdf. The name decides only this order."""
    at = {path: n for n, path in enumerate(files)}

    def place(path: str) -> tuple[int, int, int]:
        stem, suffix = os.path.splitext(path)
        while mark := _COPY_MARK.search(stem):
            stem = stem[:mark.start()]
            original = at.get(stem + suffix)
            if original is not None:
                return original, 1, at[path]
        return at[path], 0, 0

    return sorted(files, key=place)


def _why_not_now(item: PlanItem) -> str | None:
    """The code of why this item can no longer be carried out as planned, or None if it can."""
    try:
        st = os.lstat(item.source)  # a link that took the file's place is not looked through
    except FileNotFoundError:
        return 'gone'
    if (not stat.S_ISREG(st.st_mode) or safety.is_link(st)
            or (st.st_size, st.st_mtime_ns) != (item.size, item.mtime_ns)):
        return 'changed'
    return None


def _late_skip(item: PlanItem, code: str) -> PlanSkip:
    """A row for a file that no longer fits the plan. A taken name is named, as a copy is."""
    taken = item.target if code == 'name_taken' else None
    return PlanSkip(item.source, _SAYS[code], taken, code=code)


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


def _units(items: list[PlanItem]) -> list[list[int]]:
    """The indexes of items, by what moves together: the items of one family, which a plan
    puts one after the other, or one item on its own."""
    units: list[list[int]] = []
    last: str | None = None
    for n, item in enumerate(items):
        family = item.unit.family if item.unit is not None else None
        if family is not None and family == last:
            units[-1].append(n)
        else:
            units.append([n])
        last = family
    return units


def _stay_together(members: list[PlanItem], whys: list[str | None]) -> list[PlanSkip]:
    """Rows for the items of a family that all stay because one or more of them cannot move.
    whys holds the code of why each cannot, or None for one that could: it stays with them."""
    blocker = next(item for item, why in zip(members, whys) if why)
    leader = members[0]
    return [_late_skip(item, why) if why
            else _kept_row(item.source, (blocker if item is leader else leader).source)
            for item, why in zip(members, whys)]


def execute_plan(
    plan: Plan,
    progress_callback: ProgressCallback = None,
    journal_dir: str | None = None,
    folder: str = "",
    job: Watch = UNWATCHED,
) -> dict[str, Any]:
    """Carry out a plan exactly. It never picks another name or folder: the user approved these.

    A file that no longer fits the plan is left where it is and reported, as is one whose way
    now goes through a link inside folder, the folder being sorted, and every file if folder
    itself was replaced. Raises DestinationError before anything moves if a destination now
    goes through such a link. With journal_dir, raises OSError before the first move if the
    undo record cannot be written.

    The files of a family move together or not at all: when one of them no longer fits the
    plan, all of them stay, and when one fails to move, the ones that moved are put back.

    job hears which file is moving, and can stop the run between two files, or two families:
    the file on its way is finished first, also when it is copied to another drive. What moved
    stays moved, for Undo to put back, and each file the run did not come to is a row 'stopped'.
    """
    # The plan may have waited on screen while a link was put in place of a folder: of the
    # folder being sorted, of a destination or of a folder a file is in. Every look below such
    # a folder would go through what took its place, so these checks come first, and the one
    # of the folder being sorted before all others, which look below it.
    if not folder_replaced(folder, plan.folder_id):
        checked: set[str] = set()
        for item in plan.items:
            destination = os.path.dirname(item.target)
            if destination not in checked:
                checked.add(destination)
                problem = link_problem(folder, destination, item.category)
                if problem:
                    raise DestinationError(problem)
    # A journal line claims its name for this run: after a crash, recovery takes a file found at
    # that name for one the run moved, so Undo would move it, and on macOS and Linux an empty one
    # would be deleted. The plan may have waited on screen for a long time, so only what can
    # still be carried out now is written down.
    late: list[PlanSkip] = []
    todo: list[PlanItem] = []
    stopped = False  # true only if it left files behind: a Stop during the last file is too late
    ways: dict[str, str | None] = {}

    def not_now(item: PlanItem) -> str | None:
        parent = os.path.dirname(item.source)
        if parent not in ways:
            ways[parent] = _way_changed(folder, plan.folder_id, parent)
        if ways[parent]:
            return ways[parent]
        try:
            return _why_not_now(item) or ('name_taken' if os.path.lexists(item.target) else None)
        except (OSError, ValueError):
            return None  # the move below tries it and reports why it failed

    for unit in _units(plan.items):
        members = [plan.items[n] for n in unit]
        if job.stopping():
            stopped = True
            late += [_late_skip(item, 'stopped') for item in members]
            continue
        whys = [not_now(item) for item in members]
        if any(whys):
            late += _stay_together(members, whys)  # a file on its own says why it stays
        else:
            todo += members
    units = _units(todo)
    entries: list[dict[str, Any]] = [
        {'src': i.source, 'dst': i.target, 'category': i.category,
         'was': journal.file_id(i.source)} for i in todo]
    for unit in units:
        if len(unit) > 1:
            for n in unit:
                entries[n]['set'] = unit[0]  # so that a stopped Undo does not split it either
    run = journal.Run()
    run.items = {n: {'s': 'plan', **entry} for n, entry in enumerate(entries)}
    if journal_dir and entries and not job.stopping():
        run = journal.start(journal_dir, folder, entries)
    moved: list[tuple[PlanItem, str]] = []  # with the time of the move
    errors: list[dict[str, str]] = []

    def tick(n: int) -> None:
        job.at(n + 1, len(todo), todo[n].source)
        if progress_callback:
            progress_callback(n + 1, len(todo), os.path.basename(todo[n].source))

    def move(n: int, item: PlanItem, now: str) -> bool:
        """Move one item as planned. False if it stays, and then its row or error is listed."""
        # Again just before this file moves, because a run can take minutes. Between this
        # check and the move a swap is still possible, but only in that moment.
        way = _way_changed(folder, plan.folder_id, os.path.dirname(item.source),
                           os.path.dirname(item.target))
        if way:
            late.append(_late_skip(item, way))
            # Without the target: the look for a scratch copy beside it would go through the
            # link too. There is none, because this file never started to move.
            run.finish(n, 'failed', sync=True, why=_SAYS[way])
            return False
        try:
            why = _why_not_now(item)
            if why is None:
                _make_folder(run, n, os.path.dirname(item.target))
                if os.path.lexists(item.target):
                    why = 'name_taken'
                else:
                    try:
                        safe_move(item.source, item.target, run.part(n, item.target),
                                  lambda: run.mark(n, 'plan', sync=True, **journal.copy_made(
                                      item.source, run.part(n, item.target))))
                    except FileExistsError:
                        why = 'name_taken'  # taken between the check and the move
        except Exception as e:
            logger.error(f"Error moving {item.source}: {e}")
            errors.append({'file': os.path.basename(item.source), 'error': explain(e)})
            run.finish(n, 'failed', item.target, why=explain(e))
            return False
        if why is not None:
            late.append(_late_skip(item, why))
            # On disk at once: lost to a power cut, this line would leave the item planned,
            # and recovery could take a file at its name for one the run moved.
            run.finish(n, 'failed', item.target, sync=True, why=_SAYS[why])
            return False
        run.finish(n, 'moved', time=now, **journal.changed_id(run.items[n], item.target))
        return True

    def check(item: PlanItem) -> str | None:
        """Why the item cannot move now, as the move itself would find. None if it can."""
        way = _way_changed(folder, plan.folder_id, os.path.dirname(item.source),
                           os.path.dirname(item.target))
        if way:
            return way
        try:
            return _why_not_now(item) or ('name_taken' if os.path.lexists(item.target) else None)
        except (OSError, ValueError):
            return None  # the move tries it and reports why it failed

    def put_back(n: int, item: PlanItem, failed: PlanItem, now: str) -> None:
        """Move an item of a family back where it was, because failed could not move. One
        that cannot go back stays moved, as Undo would leave it, and is listed in errors."""
        back: str | None = None
        why = _way_changed(folder, plan.folder_id, os.path.dirname(item.source),
                           os.path.dirname(item.target))
        if why:
            why = _SAYS[why].lower()
        else:
            try:
                back = _undo_item(run, n, item.source, item.target)
            except Exception as e:
                logger.error(f"Could not put back {item.target}: {e}")
                if run.items[n]['s'] == 'undoing':
                    run.finish(n, 'moved', run.items[n].get('to'))  # as Undo does then
                why = explain(e)
        if back is None:
            errors.append({'file': os.path.basename(item.source), 'error': (
                f"It moved, but could not be put back with the files kept together with it: "
                f"{why}")})
            moved.append((item, now))
            return
        # Back at its own name it never moved, as far as the run's record goes. Under another
        # name, because its own was taken meanwhile, it is where Undo would have put it.
        because = f"{PUT_BACK} ({os.path.basename(failed.source)})"
        if back == item.source:
            run.finish(n, 'failed', back, sync=True, why=because)
        else:
            run.finish(n, 'undone', back, sync=True, during=True, why=because,
                       **journal.changed_id(run.items[n], back))
        late.append(PlanSkip(item.source, because,
                             back if back != item.source else None, code='put_back'))

    try:
        for at, unit in enumerate(units):
            if job.stopping():
                stopped = True
                rest = [n for later in units[at:] for n in later]
                run.never_started(rest, _SAYS['stopped'])
                late += [_late_skip(todo[n], 'stopped') for n in rest]
                break
            members = [todo[n] for n in unit]
            if len(unit) > 1:
                # Checked whole again just before its first file moves: a family whose files
                # cannot all move does not start.
                whys = [check(item) for item in members]
                if any(whys):
                    rows = _stay_together(members, whys)
                    for n, row in zip(unit, rows):
                        tick(n)
                        run.finish(n, 'failed', sync=True, why=row.reason)
                    late += rows
                    continue
            done: list[tuple[int, PlanItem, str]] = []
            for k, n in enumerate(unit):
                tick(n)
                now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                if move(n, todo[n], now):
                    done.append((n, todo[n], now))
                    continue
                # It stays, so the files kept together with it stay too, or go back.
                for m, item, when in reversed(done):
                    put_back(m, item, todo[n], when)
                for m in unit[k + 1:]:
                    tick(m)
                    row = _kept_row(todo[m].source, members[0].source)
                    run.finish(m, 'failed', sync=True, why=row.reason)
                    late.append(row)
                break
            else:
                moved += [(item, when) for _, item, when in done]
        # What was to move and did not. A file that is gone stayed nowhere.
        gone = sum(1 for row in late if row.code == 'gone')
        run.note(stayed=len(plan.items) - len(moved) - gone)
    finally:
        run.close()

    created = run.made_dirs()
    if errors or late:
        # A file that did not move may have left a new folder empty.
        created = remove_empty_dirs(created, run.made_at())
    return {
        'dry_run': False,
        'total_processed': len(plan.items) + len(plan.skipped),
        'total_moved': len(moved),
        'total_size_bytes': sum(item.size for item, _ in moved),
        'log_data': [_log_entry(item, when, dry_run=False) for item, when in moved],
        'moves': [(item.source, item.target) for item, _ in moved],
        'created_dirs': created,
        # The plan's own rows first, then the ones found during the run. The UI relies on it.
        'skipped': [asdict(s) for s in [*plan.skipped, *late]],
        'errors': errors,
        'stopped': stopped,
    }


def _log_entry(item: PlanItem, time: str, dry_run: bool) -> dict[str, Any]:
    return {
        'time': time,
        'original_path': item.source,
        'new_path': item.target,
        'category': item.category,
        'dry_run': dry_run,
    }


def match_details(item: PlanItem) -> dict[str, Any]:
    """How the rule table matched the item, whether its move crosses drives, the family it is
    kept together with and the synced folder it leaves, as the plan sends them for its notes.
    detected_kind is the plain words for detected_type: 'a PDF'."""
    kind = sniff.describe(item.detected_type) if item.detected_type else None
    return {'how': item.how, 'suffix': item.suffix, 'subfolder': item.subfolder,
            'folder_renamed': item.folder_renamed, 'compound': item.compound,
            'detected_type': item.detected_type, 'detected_kind': kind,
            'name_type': item.name_type, 'cross_drive': item.cross_drive,
            'unit': asdict(item.unit) if item.unit is not None else None,
            'leaves_sync': item.leaves_sync}


def download_origins(plan: Plan, folder: str, sources: Iterable[str]) -> dict[str, str | None]:
    """The site each of these files of the plan was downloaded from, by source: a host name
    such as 'example.com', or None when the system recorded none or the file is not read.

    Only files the plan moves count, each read once; any other source is left out of the
    result. folder is the folder the plan sorts. A file is read only while the way to it is
    as the scan saw it, never through a link that took a folder's place since then, and
    origin never follows a link or opens a cloud-only file. The hosts are for the screen
    alone: a host is part of the user's browsing history, so none goes into a journal, an
    export or a log, and PlanItem holds none.
    """
    planned = {item.source for item in plan.items}
    ways: dict[str, str | None] = {}
    found: dict[str, str | None] = {}
    for source in sources:
        if source in found or source not in planned:
            continue
        host = None
        # Before any look at the disk, which would read the file Windows makes of such a name.
        # A plan leaves such files alone, so this guards only a plan made some other way.
        if not safety.reserved_part(source):
            parent = os.path.dirname(source)
            if parent not in ways:
                ways[parent] = _way_changed(folder, plan.folder_id, parent)
            if ways[parent] is None:
                host = origin.download_origin(source)
        found[source] = host
    return found


def build_preview(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
    folder: str = "",
    table: RuleTable | None = None,
    content: ContentTypes | None = None,
    families: Families | None = None,
) -> list[dict[str, Any]]:
    """The plan in the shape of the old preview. folder is the folder being sorted, and
    families what plan_families() found for these files, as for build_plan."""
    plan = build_plan(files, config, categories, dup_strategy, folder=folder, table=table,
                      content=content, families=families)
    return [{
        'current_path': item.source,
        'destination_path': item.target,
        'category': item.category,
        'duplicate': item.renamed,
        **match_details(item),
    } for item in plan.items]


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
    table: RuleTable | None = None,
    content: ContentTypes | None = None,
    families: Families | None = None,
) -> dict[str, Any]:
    """Plan and, unless dry_run, carry out in one call. The UI does not use this: it approves a plan.

    folder is the folder being sorted. With journal_dir, raises OSError before the first move
    if the journal cannot be written. families is what plan_families() found for these files:
    without it, each file is planned on its own.
    """
    plan = build_plan(files, config, categories, dup_strategy, left_alone, folder, table=table,
                      content=content, families=families)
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
        'stopped': False,
    }


def undo_run(
    run: journal.Run,
    job: Watch = UNWATCHED,
    runs: Sequence[journal.Run] = (),
    only: Collection[int] | None = None,
) -> dict[str, Any]:
    """Put back everything from this run that is not back yet, or only these items of it. Never
    replaces a file.

    runs is every run, newest first. A file that later runs moved on is followed through their
    records, when those prove that it is this one, and goes back from where it is now. Otherwise
    it stays, and the reply names the run that moved it.

    Files kept together go back together or stay together when one of them is out of reach. Of
    items that were asked for by number, only those go back: the person named them.

    job hears which file goes back, and can stop between two files, but not between two that
    are kept together. The files not reached stay in the run's record as moved, so the next Undo
    carries on with them.
    """
    success = 0
    stopped = False
    failures: list[dict[str, Any]] = []
    conflicts: list[dict[str, str]] = []
    record = history.History(runs or [run])
    if only is not None:
        only = frozenset(only)  # asked for each item, and a run can have 100,000

    def fail(n: int, code: str, sentence: str, by: journal.Run | None = None) -> None:
        item = run.items[n]
        failures.append({'item': n, 'original_path': item['src'], 'path': item['dst'], 'code': code,
                         'error': sentence, 'later_run': history.name_of(by)})

    try:
        todo = [n for n, item in sorted(run.items.items(), reverse=True)
                if item['s'] == 'moved' and (only is None or n in only)]
        for n, item in sorted(run.items.items(), reverse=True):
            # Cut off in an earlier Undo. Reading the records settles it once the folder can be read.
            if item['s'] == 'undoing' and (only is None or n in only):
                fail(n, 'failed', f"{os.path.basename(item['dst'])}: {NOT_SETTLED}")
        places = dict(zip(todo, record.trace([(run, n, run.items[n]) for n in todo])))
        # The sets with a file that cannot go back, by what keeps it. Not one that is gone: the
        # rest of its set would wait for it forever.
        held = record.held(run, places) if only is None else {}
        together: Any = None  # the set of the file before, from the run's record
        run.owed = len(record.runs) > 1
        for done, n in enumerate(todo):
            item, place = run.items[n], places[n]
            if job.stopping() and (together is None or item.get('set') != together):
                stopped = True
                break
            together = item.get('set')
            job.at(done + 1, len(todo), item['src'])
            src, name = item['src'], os.path.basename(item['dst'])
            if place.later is not None:
                fail(n, 'moved_again', f"{name}: {MOVED_AGAIN} "
                     f"({place.later.info.get('started', '')}). Undo that run first.", place.later)
                continue
            record.look_again()  # an Undo can take minutes, and a link can come at any time
            if record.behind_link(place, src):
                fail(n, 'link_on_the_way', f"{name}: {LINK_ON_THE_WAY.lower()}")
                continue
            if together is not None and together in held:
                other = os.path.basename(run.items[held[together]]['dst'])
                fail(n, 'family', f"{name}: kept with a file that cannot go back: {other}")
                continue
            try:
                found = record.look(place)
            except OSError as e:  # it may well be there, so the next Undo asks again
                fail(n, 'failed', f"{name}: {explain(e)}")
                continue
            if found == 'other_drive':
                fail(n, 'other_drive', f"{name}: {OTHER_DRIVE}")
                continue
            if found == 'gone':
                fail(n, 'gone', f"{name} no longer exists")
                if os.path.isdir(os.path.dirname(place.path)):
                    run.finish(n, 'gone')  # else its drive may be unplugged: keep it
                continue
            try:
                target = _undo_item(run, n, src, place.path, place.via)
            except Exception as e:
                logger.error(f"Error restoring {place.path}: {e}")
                fail(n, 'failed', f"{name}: {explain(e)}")
                run.finish(n, 'moved', run.items[n].get('to'))
                continue
            run.finish(n, 'undone', back=journal.now(), **journal.changed_id(item, target))
            success += 1
            if target != src:
                conflicts.append({'original_path': src, 'restored_as': target})
        journal.settle(run, record.runs, [n for n in todo if run.items[n]['s'] == 'undone'])
        run.owed = False
    finally:
        run.close()
    # Only the empty ones go. A folder still in use, or reached through a new link, stays.
    remove_empty_dirs(run.made_dirs(), run.made_at())
    for other in {id(r): r for place in places.values() for r, _ in place.via}.values():
        remove_empty_dirs(other.made_dirs(), other.made_at())
    if any(map(_is_empty, {os.path.dirname(place.path) for place in places.values()})):
        # Made by a run that was undone while files of this one were still in it.
        for other in record.runs:
            if other is not run and not other.tally.moved:
                remove_empty_dirs(other.made_dirs(), other.made_at())
    errors = [f['error'] for f in failures]
    return {
        'success': success, 'failed': len(errors), 'errors': errors, 'not_put_back': failures,
        'conflicts': conflicts, 'remaining': len(record.can_go_back(run)), 'stopped': stopped,
    }


def _is_empty(folder: str) -> bool:
    try:
        return not os.listdir(folder)
    except OSError:
        return False


def _undo_item(run: journal.Run, n: int, src: str, dst: str,
               via: Sequence[tuple[journal.Run, int]] = ()) -> str:
    """Move the file of this item from dst, where it is now, back to src. Returns its new path.
    via names the items of the later runs that brought it to dst, if any did."""
    # An older version may have moved a file out of a folder such as 'photos ', which Windows
    # reads as 'photos'. The move back refuses that name, and makedirs would first make the
    # folder Windows reads it as, so the refusal comes first.
    refuse_reserved(src)
    # On disk before the move, so that a crash in the middle leaves enough to finish it.
    # Where the file is now, when a later run or its Undo left it somewhere else than this run did,
    # and always after an Undo that failed, whose record may name a place that is no longer true.
    item = run.items[n]
    way: dict[str, Any] = {}
    if via or 'at' in item or journal.path_key(dst) != journal.path_key(item['dst']):
        way = {'at': dst, 'via': [[r.id, m] for r, m in via]}
    if journal.path_key(src) == journal.path_key(dst):  # a later run brought it back already
        run.mark(n, 'undoing', to=src, copied=False, **way)
        return src
    parent = os.path.dirname(src)
    os.makedirs(parent, exist_ok=True)
    root, ext = os.path.splitext(os.path.basename(src))
    taken: dict[str, int] = {}
    target = src
    for _ in range(MAX_NAME_TRIES):
        if os.path.lexists(target):
            target = _free_path(parent, f"{root} (restored){ext}", taken)
        run.mark(n, 'undoing', to=target, copied=False, **way)
        try:
            safe_move(dst, target, run.part(n, target),
                      lambda: run.mark(n, 'undoing', sync=True,
                                       **journal.copy_made(dst, run.part(n, target))))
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
