"""File organization: planning, carrying out a plan, undo. Matching is the rule table's (rules)."""

from __future__ import annotations

import logging
import os
import stat
import unicodedata
from collections.abc import Iterable
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any, Callable

from . import duplicates, journal, safety, sniff
from .config import ConfigDict, destination_problems, link_problem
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
NAME_TAKEN = "Its new name was taken after the plan was made"
# Something was put in place of a folder after the scan or the plan looked at it.
LINK_ON_THE_WAY = "A folder on its way is now a link"
FOLDER_REPLACED = "The folder being sorted was replaced"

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
class PlanItem:
    source: str
    target: str
    category: str
    size: int
    mtime_ns: int
    renamed: bool  # the file's own name was taken there, so it gets a number
    # How the rule table matched the file (rules.Match), for the notes the plan shows. The
    # defaults suit a file matched by its plain extension.
    how: How = 'extension'
    suffix: str = ''
    subfolder: str = ''
    folder_renamed: bool = False
    compound: str | None = None  # the two-part type read as one, '.tar.gz' or '.tar.lz4'
    # The listed type the file's first bytes showed, when they decided its rule: '.pdf'.
    detected_type: str | None = None
    # Where the drive of the target starts, 'D:' or '/Volumes/Backup', when it is another drive
    # than the file's own: the move copies the file, checks the copy, then removes it here.
    cross_drive: str | None = None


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
    """

    def __init__(self, table: RuleTable, folder: str = "",
                 folder_id: safety.EntryId | None = None) -> None:
        self.table = table
        self._folder, self._folder_id = folder, folder_id
        self._ways: dict[str, str | None] = {}
        self._found: dict[str, str | None] = {}

    def match(self, path: str) -> Match:
        m = self.table.match(path)
        if m.listed:
            return m
        if path not in self._found:
            self._found[path] = self._read(path, m.suffix)
        found = self._found[path]
        return m if found is None else self.table.by_content(found)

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
                self._entries = list(entries)
        except FileNotFoundError:
            pass  # made when the first file moves in
        self.taken = {_name_key(entry.name) for entry in self._entries}
        self._next: dict[str, int] = {}
        self._by_size: dict[int, list[str]] | None = None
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
                    # the only place RECALL_ON_OPEN is reported. It describes a link itself.
                    st = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                # Opening a name Windows reads as another would read that other file.
                if (safety.is_link(st) or safety.is_reserved_name(entry.name)
                        or safety.file_skip_reason(entry.name, st, siblings)):
                    continue
                self._by_size.setdefault(st.st_size, []).append(entry.path)
        return self._by_size.setdefault(size, [])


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
    hashes: dict[str, str | None] = {}
    promised: dict[str, str] = {}  # source to target, for the files this plan moves

    def digest(path: str) -> str | None:
        if path not in hashes:
            hashes[path] = duplicates.file_hash(path)
        return hashes[path]

    def plan_one(fp: str, source: str) -> None:
        parent = os.path.dirname(source)
        if parent not in ways:
            # Before any look at the file: through a link put in place of a folder the scan
            # listed, it would see another place's file under this one's name.
            ways[parent] = _way_changed(folder, folder_id, parent)
        way = ways[parent]
        if way:
            skipped.append(PlanSkip(source, _SAYS[way], code=way))
            return
        try:
            st = os.lstat(fp)  # never through a link: one may have taken the file's place
        except FileNotFoundError:
            return
        except OSError as e:
            why = f"Cannot be read: {e.strerror or e}"
            skipped.append(PlanSkip(source, why, code='unreadable'))
            return
        if not stat.S_ISREG(st.st_mode) or safety.is_link(st):
            return  # no longer the plain file the scan found
        if os.path.basename(source).startswith(PART_PREFIX):
            skipped.append(PlanSkip(source, _SAYS['scratch_copy'], code='scratch_copy'))
            return
        m = match_file(fp)  # reads the first bytes only if the name gives no listed type
        destination, category = m.destination, m.category
        if destination is None:
            why = f"Category '{category}' has no destination folder"
            skipped.append(PlanSkip(source, why, code='no_destination'))
            return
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
                skipped.append(PlanSkip(source, why, code='destination_unusable'))
                return
        dest = destinations[key]

        # Compared by device and file number, so case and links do not matter.
        if parent not in source_folders:
            source_folders[parent] = _folder_id(parent)
        if dest.folder_id is not None and dest.folder_id == source_folders[parent]:
            skipped.append(PlanSkip(source, _SAYS['in_place'], code='in_place'))
            return

        # Empty files are all equal, which says nothing, so they are never treated as copies.
        # A link is never a copy either: it may lead to the only real file.
        if dup_strategy == SKIP_IDENTICAL and st.st_size > 0 and not os.path.islink(source):
            same_size = dest.files_of_size(st.st_size)
            own = digest(source) if same_size else None
            match = next((c for c in same_size if own is not None and digest(c) == own), None)
            if match is not None:
                # A copy this plan moves is named where it will be, which is where to look for it.
                where = os.path.normpath(promised.get(match, match))
                skipped.append(PlanSkip(source, _SAYS['identical'], where, code='identical'))
                return
            same_size.append(source)

        base = os.path.basename(source)
        name = dest.reserve(base)
        target = os.path.join(destination, name)
        promised[source] = target
        items.append(PlanItem(
            source=source, target=target, category=category,
            size=st.st_size, mtime_ns=st.st_mtime_ns, renamed=name != base,
            how=m.how, suffix=m.suffix, subfolder=m.subfolder,
            folder_renamed=m.folder_renamed, compound=two_part_type(fp, m),
            detected_type=m.suffix if m.how == 'content' else None,
            # The file's own lstat against the destination's: by device, which a move can
            # rename within and must copy across.
            cross_drive=dest.other_drive(st.st_dev),
        ))

    for fp in files:
        if safety.reserved_part(fp):
            # Before abspath, lstat or open, which would each act on the name Windows makes of
            # this one: another file's. normpath keeps the name as it is.
            odd = os.path.normpath(os.path.join(os.getcwd(), fp))
            skipped.append(PlanSkip(odd, _LEFT_ALONE['reserved name'], code='reserved_name'))
            continue
        source = os.path.abspath(fp)  # the journal needs full paths whatever the working folder is
        try:
            plan_one(fp, source)
        except DestinationError:
            raise  # it stops the whole run, like a bad destination found before the loop
        except Exception as e:  # one odd file or setting must not stop the plan
            logger.error(f"Error planning {fp}: {e}")
            why = f"Could not be planned: {explain(e)}"
            skipped.append(PlanSkip(source, why, code='not_planned'))
    return Plan(items, skipped + left_alone_rows(left_alone), folder_id)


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


def execute_plan(
    plan: Plan,
    progress_callback: ProgressCallback = None,
    journal_dir: str | None = None,
    folder: str = "",
) -> dict[str, Any]:
    """Carry out a plan exactly. It never picks another name or folder: the user approved these.

    A file that no longer fits the plan is left where it is and reported, as is one whose way
    now goes through a link inside folder, the folder being sorted, and every file if folder
    itself was replaced. Raises DestinationError before anything moves if a destination now
    goes through such a link. With journal_dir, raises OSError before the first move if the
    undo record cannot be written.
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
    ways: dict[str, str | None] = {}
    for item in plan.items:
        parent = os.path.dirname(item.source)
        if parent not in ways:
            ways[parent] = _way_changed(folder, plan.folder_id, parent)
        way = ways[parent]
        if way:
            late.append(_late_skip(item, way))
            continue
        try:
            why = _why_not_now(item) or ('name_taken' if os.path.lexists(item.target) else None)
        except (OSError, ValueError):
            why = None  # the move below tries it and reports why it failed
        if why is None:
            todo.append(item)
        else:
            late.append(_late_skip(item, why))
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
            # Again just before this file moves, because a run can take minutes. Between this
            # check and the move a swap is still possible, but only in that moment.
            way = _way_changed(folder, plan.folder_id, os.path.dirname(item.source),
                               os.path.dirname(item.target))
            if way:
                late.append(_late_skip(item, way))
                # Without the target: the look for a scratch copy beside it would go through the
                # link too. There is none, because this file never started to move.
                run.finish(n, 'failed', sync=True)
                continue
            try:
                why = _why_not_now(item)
                if why is None:
                    _make_folder(run, n, os.path.dirname(item.target))
                    if os.path.lexists(item.target):
                        why = 'name_taken'
                    else:
                        try:
                            safe_move(item.source, item.target, run.part(n, item.target),
                                      lambda: run.mark(n, 'plan', sync=True, copied=True))
                        except FileExistsError:
                            why = 'name_taken'  # taken between the check and the move
            except Exception as e:
                logger.error(f"Error moving {item.source}: {e}")
                errors.append({'file': base, 'error': explain(e)})
                run.finish(n, 'failed', item.target)
                continue
            if why is not None:
                late.append(_late_skip(item, why))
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


def match_details(item: PlanItem) -> dict[str, Any]:
    """How the rule table matched the item, and whether its move crosses drives, as the plan
    sends it for its notes. detected_kind is the plain words for detected_type: 'a PDF'."""
    kind = sniff.describe(item.detected_type) if item.detected_type else None
    return {'how': item.how, 'suffix': item.suffix, 'subfolder': item.subfolder,
            'folder_renamed': item.folder_renamed, 'compound': item.compound,
            'detected_type': item.detected_type, 'detected_kind': kind,
            'cross_drive': item.cross_drive}


def build_preview(
    files: list[str],
    config: ConfigDict,
    categories: list[str],
    dup_strategy: str = RENAME,
    folder: str = "",
    table: RuleTable | None = None,
    content: ContentTypes | None = None,
) -> list[dict[str, Any]]:
    """The plan in the shape of the old preview. folder is the folder being sorted."""
    plan = build_plan(files, config, categories, dup_strategy, folder=folder, table=table,
                      content=content)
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
) -> dict[str, Any]:
    """Plan and, unless dry_run, carry out in one call. The UI does not use this: it approves a plan.

    folder is the folder being sorted. With journal_dir, raises OSError before the first move
    if the journal cannot be written.
    """
    plan = build_plan(files, config, categories, dup_strategy, left_alone, folder, table=table,
                      content=content)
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
    # An older version may have moved a file out of a folder such as 'photos ', which Windows
    # reads as 'photos'. The move back refuses that name, and makedirs would first make the
    # folder Windows reads it as, so the refusal comes first.
    refuse_reserved(src)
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
