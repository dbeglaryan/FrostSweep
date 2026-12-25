"""Files with the same name, and exact copies. A plan that leaves copies behind finds them here too.

Copies are found in steps, so that a folder of large videos is not read end to end. Files of
different sizes cannot be copies, so only files that share a size with another file are read.
A small one is read in full at once. Of a bigger one, only the start and the end are read
first, and all of it only when those match another file's. The md5 of all of a file decides.

Opening a file takes far longer than reading a small one, above all on Windows, where the virus
scanner looks at it first. So several files are opened at a time (compare).
"""

from __future__ import annotations

import contextlib
import errno
import hashlib
import logging
import os
import stat
import sys
import threading
from collections import deque
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence, Set
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from typing import Any

from .jobs import UNWATCHED, Watch
from .safety import file_stat, fold

logger = logging.getLogger(__name__)

# A link that took a scanned file's place is not opened, and a pipe does not make the open
# wait. Windows has neither flag, so there _open looks at the file just before opening it.
_OPEN_FLAGS = (os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
               | getattr(os, 'O_NONBLOCK', 0))

# A file of up to SMALL_FILE bytes is read in full at once: reading parts of it first would save
# little, and would cost a copy a second open, a large share of the time its full read takes.
# Of a bigger file, the first and the last PART_SIZE bytes are read first. Two files of one
# size that are not copies usually differ there, in a header, or in an index or a tag that many
# formats keep at the end. 4 KiB is a block on most file systems, so a disk reads no less, and
# a copy, read in full after its parts, is read hardly more than once.
SMALL_FILE = 128 * 1024
PART_SIZE = 4 * 1024
# How much a read of a whole file takes at a time. Each piece is a new bytes object, and md5
# took longer over pieces of 512 KiB or 1 MiB than over 64 or 256 KiB (measured on Windows).
_CHUNK = 256 * 1024
# How many files are read at a time. Measured on Windows with 3,000 new files of 2 KiB on an SSD:
# 1 took 14 seconds or more, 2 took 6, 4 took 3.5, 8 took 2.3, and 16 or 32 were no faster. Each
# holds one piece at most. On a network drive most of the time is waiting, which this shortens too,
# and a spinning disk picks the nearest of a few short reads first.
READERS = 8
# Of the files bigger than this, one is read in full at a time, as before there were threads: two
# long files read in turns would make a spinning disk jump between them all the time.
LARGE_FILE = 1024 * 1024


@dataclass
class Group:
    """Files of one size, which is not 0, for compare. A file is the list of the paths to it, and
    is read through the first."""
    files: Sequence[list[str]]
    # The paths of the files that are already where these files go. Only the first with each
    # content is looked for, so there may be many, and most are then not opened.
    there: Sequence[str] = ()
    # The paths in files that no copy is looked for in there.
    not_sought: Set[str] = frozenset()


@dataclass
class Compared:
    """What compare found in one group of files, each file as the list of the paths to it."""
    copies: list[tuple[str, list[list[str]]]] = field(default_factory=list)  # by the md5 they share
    unreadable: list[str] = field(default_factory=list)  # the paths that could not be compared


class _Reading(Watch):
    """What the threads that read ask: whether the job was told to stop, or their results are no
    longer wanted because of an error."""

    def __init__(self, job: Watch) -> None:
        self._job = job
        self.over = False

    def stopping(self) -> bool:
        return self.over or self._job.stopping()


def compare(groups: Sequence[Group], looked: Mapping[str, os.stat_result],
            job: Watch = UNWATCHED,
            may_open: Callable[[str], bool] = lambda path: True) -> list[Compared]:
    """The exact copies in each of these groups. The answer does not depend on which file is read
    first: it is in the order given. Of the files in there, it has the first with each content
    that is sought, and it may have later ones too.

    A path that cannot be read, or is not as looked saw it, is reported and taken off the list of
    its file, and the next takes its place. A path in there that is not in looked is looked at
    just before it is first read. may_open is asked before that, and before each path is opened.

    job hears how many of the files it is done with. A file counts as done once it is known whether
    it has a copy: a big one may be read twice, its parts and then all of it, but counts once. One
    in there counts too when it need not be read. When job is told to stop, this raises
    jobs.Stopped as soon as each thread has read the piece in its hands, so none is left behind.
    """
    reading = _Reading(job)
    pool = ThreadPoolExecutor(READERS, thread_name_prefix='compare')
    try:
        return _Comparison(groups, looked, job, may_open, reading, pool).run()
    finally:
        reading.over = True  # after an error, nobody waits for the files not read yet
        pool.shutdown(cancel_futures=True)


# A file to read: the number of its group, the md5 its parts have if all of it is to be read now,
# or None for the first read, and the paths to it.
_ToRead = tuple[int, str | None, list[str]]
_Answer = tuple[str | None, list[str]]  # the md5, and the paths given up on


class _Comparison:
    """One call of compare. Only read runs in the threads, all else in the one that called."""

    def __init__(self, groups: Sequence[Group], looked: Mapping[str, os.stat_result], job: Watch,
                 may_open: Callable[[str], bool], reading: _Reading,
                 pool: ThreadPoolExecutor) -> None:
        self.groups, self.job, self.may_open = groups, job, may_open
        self.reading, self.pool = reading, pool
        self.looked = dict(looked)
        self.sizes = [looked[g.files[0][0]].st_size if g.files else 0 for g in groups]
        self.small = [size <= SMALL_FILE for size in self.sizes]
        self.one_large = threading.Lock()
        self.total, self.done = sum(len(g.files) + len(g.there) for g in groups), 0
        self.found = [Compared() for _ in groups]
        # By group and what was read first: all of a small file, and the parts of a big one.
        self.alike: list[dict[str, list[list[str]]]] = [{} for _ in groups]
        # The big files that were read in full, by group and parts, and then by the md5 of it all.
        self.in_full: dict[tuple[int, str], dict[str, list[list[str]]]] = {}

    def run(self) -> list[Compared]:
        self.read_first()
        self.find_small_there()
        self.read_in_full([(n, parts) for n, alike in enumerate(self.alike) if not self.small[n]
                           for parts, _ in _shared(alike)])
        self.find_big_there()
        for n, alike in enumerate(self.alike):
            if self.small[n]:
                self.found[n].copies = _shared(alike)
        for (n, _), by_md5 in self.in_full.items():
            self.found[n].copies += _shared(by_md5)
        return self.found

    def read(self, n: int, paths: list[str], whole: bool) -> _Answer:
        """The md5 of all of a file (whole), or of its parts, and the paths given up on."""
        lost: list[str] = []
        while paths:
            path = paths[0]
            self.reading.check()
            try:
                if not self.may_open(path):
                    raise _changed(path)
                then = self.looked.get(path) or file_stat(path)
                if then is None or then.st_size != self.sizes[n]:
                    raise _changed(path)
                self.looked[path] = then  # a big one must still be the same at its full read
                return _digest(path, then, whole, self.reading, self.one_large), lost
            except (OSError, ValueError) as e:  # ValueError: a name the system cannot open
                logger.warning(f"Cannot compare {path}: {e}")
                lost.append(paths.pop(0))
        return None, lost

    def read_all(self, todo: Iterable[_ToRead]) -> Iterator[tuple[_ToRead, str | None]]:
        """Each of these with its md5, in this order. Only a few wait at a time, so that a folder
        of many files does not fill the memory, and so that todo, which is asked for the next one
        only when there is room, can leave out what the answers so far have made needless."""
        waiting: deque[tuple[str, _ToRead, Future[_Answer]]] = deque()

        def oldest() -> tuple[_ToRead, str | None]:
            path, file, answer = waiting.popleft()
            self.job.at(self.done + 1, self.total, path)
            md5, lost = answer.result()
            self.found[file[0]].unreadable += lost
            return file, md5

        for file in todo:
            self.job.check()
            n, parts, paths = file
            whole = self.small[n] or parts is not None
            # Its name is taken here, because a thread may take it off the list.
            waiting.append((paths[0], file, self.pool.submit(self.read, n, paths, whole)))
            if len(waiting) >= 2 * READERS:
                yield oldest()
        while waiting:
            yield oldest()

    def sought(self, n: int, by_md5: dict[str, list[list[str]]]) -> set[str]:
        """The keys of by_md5 that a copy in there is looked for."""
        group = self.groups[n]
        return {md5 for md5, same in by_md5.items() if group.there
                and any(paths[0] not in group.not_sought for paths in same)}

    def read_first(self) -> None:
        """All of each small file, and the parts of each big one, but none in there."""
        unread = [len(group.files) for group in self.groups]
        for (n, _, paths), md5 in self.read_all(
                (n, None, paths) for n, group in enumerate(self.groups) for paths in group.files):
            unread[n] -= 1
            if md5 is not None:
                self.alike[n].setdefault(md5, []).append(paths)
            if self.small[n]:
                self.done += 1
            elif unread[n] == 0 and not self.groups[n].there:
                self.done += len(self.groups[n].files) - sum(
                    len(same) for _, same in _shared(self.alike[n]))

    def read_in_full(self, parts_shared: list[tuple[int, str]]) -> None:
        """All of each big file with these parts, but none in there."""
        for key in parts_shared:
            self.in_full[key] = {}
        self.keep(self.read_all((n, parts, paths) for n, parts in parts_shared
                                for paths in self.alike[n][parts]))

    def keep(self, answers: Iterable[tuple[_ToRead, str | None]]
             ) -> list[tuple[tuple[int, str], str]]:
        """Note the files read in full, and return the parts and the md5 of each."""
        kept: list[tuple[tuple[int, str], str]] = []
        for (n, parts, paths), md5 in answers:
            self.done += 1
            if md5 is not None and parts is not None:
                self.in_full[n, parts].setdefault(md5, []).append(paths)
                kept.append(((n, parts), md5))
        return kept

    def find_small_there(self) -> None:
        """The first small file in there with each content that is sought."""
        missing = [self.sought(n, alike) if self.small[n] else set()
                   for n, alike in enumerate(self.alike)]

        def todo() -> Iterator[_ToRead]:
            for n, group in enumerate(self.groups):
                for path in group.there if self.small[n] else ():
                    if missing[n]:
                        yield n, None, [path]
                    else:
                        self.done += 1

        for (n, _, paths), md5 in self.read_all(todo()):
            self.done += 1
            if md5 is not None and md5 in self.alike[n]:
                self.alike[n][md5].append(paths)
                missing[n].discard(md5)

    def find_big_there(self) -> None:
        """The first big file in there with each content that is sought. In turns: parts are read
        until each that is sought has turned up, and only then the files with them in full. So one
        that is found early does not cost a look at all the others."""
        open_groups = [n for n, group in enumerate(self.groups)
                       if group.there and not self.small[n]]
        # Parts of files whose copy in there, if there is one, was not found yet.
        sought = {n: self.sought(n, self.alike[n]) for n in open_groups}
        missing: dict[tuple[int, str], set[str]] = {}  # and then the md5s that were not found yet
        at = dict.fromkeys(open_groups, 0)  # how many in there have had their turn
        while open_groups:
            wanted = {n: set(sought[n]) for n in open_groups}

            def todo() -> Iterator[_ToRead]:
                for n in open_groups:
                    there = self.groups[n].there
                    while wanted[n] and at[n] < len(there):
                        at[n] += 1
                        yield n, None, [there[at[n] - 1]]

            maybe: dict[tuple[int, str], deque[list[str]]] = {}
            for (n, _, paths), parts in self.read_all(todo()):
                if parts is not None and parts in sought[n]:
                    maybe.setdefault((n, parts), deque()).append(paths)
                    wanted[n].discard(parts)
                else:
                    self.done += 1
            self.read_in_full([key for key in maybe if key not in self.in_full])
            for key in maybe:
                if key not in missing:
                    missing[key] = self.sought(key[0], self.in_full[key])
            self.read_maybe(maybe, missing)

            still = []
            for n in open_groups:
                sought[n] = {parts for parts in sought[n] if missing.get((n, parts), True)}
                group = self.groups[n]
                if sought[n] and at[n] < len(group.there):
                    still.append(n)
                else:  # the rest has no copy, or need not be read
                    self.done += len(group.there) - at[n] + len(group.files) - sum(
                        len(same) for parts, same in self.alike[n].items()
                        if (n, parts) in self.in_full)
            open_groups = still

    def read_maybe(self, maybe: dict[tuple[int, str], deque[list[str]]],
                   missing: dict[tuple[int, str], set[str]]) -> None:
        """Read the files in there whose parts are sought in full, in their order, until each of
        the md5s that are missing is found: a large one by one, and others a few at a time."""

        def todo() -> Iterator[_ToRead]:
            for key, files in maybe.items():
                few = 1 if self.sizes[key[0]] > LARGE_FILE else READERS
                for _ in range(min(few, len(files))):
                    yield *key, files.popleft()

        while maybe:
            for key, files in list(maybe.items()):
                if not (missing[key] and files):
                    self.done += len(files)
                    del maybe[key]
            for key, md5 in self.keep(self.read_all(todo())):
                missing[key].discard(md5)


def _shared(by_md5: dict[str, list[list[str]]]) -> list[tuple[str, list[list[str]]]]:
    return [(md5, same) for md5, same in by_md5.items() if len(same) > 1]


def detect_duplicates(files: list[str], job: Watch = UNWATCHED) -> dict[str, Any]:
    """The files that share a name or their content. job hears how many files of those that must
    be read it has come to, and can stop the search at any point, by jobs.Stopped."""
    # Each file once, as the list of the paths to it in the order given. Its first path is the
    # one compared and listed. Another path to it, such as a hard link, is only counted, since
    # removing it would free nothing. It takes the first one's place only when the paths before
    # it cannot be read, so that the file is still compared.
    paths_of: list[list[str]] = []
    looked: dict[str, os.stat_result] = {}  # what the one look at each path saw
    file_of: dict[tuple[int, int, int, int, int], list[str]] = {}  # by what its paths share
    unreadable: list[str] = []

    def cannot_compare(path: str, e: OSError) -> None:
        logger.warning(f"Cannot compare {path}: {e}")
        unreadable.append(path)

    for path in files:
        job.look(path)
        try:
            st = file_stat(path, strict=True)
        except OSError as e:  # gone, or it cannot be looked at: the user is told
            cannot_compare(path, e)
            continue
        if st is None:
            continue  # a link or a folder took the file's place, so it is not compared
        looked[path] = st
        same_file = _identity(st)
        if same_file is not None and same_file in file_of:
            file_of[same_file].append(path)
            continue
        paths_of.append([path])
        if same_file is not None:
            file_of[same_file] = paths_of[-1]

    # Names the file system takes for one name are one group, shown as first spelled.
    by_name: dict[str, list[str]] = {}
    spelled: dict[str, str] = {}
    for paths in paths_of:
        name = os.path.basename(paths[0])
        by_name.setdefault(spelled.setdefault(fold(name), name), []).append(paths[0])
    name_dupes = {k: v for k, v in by_name.items() if len(v) > 1}

    by_size: dict[int, list[list[str]]] = {}
    for paths in paths_of:
        by_size.setdefault(looked[paths[0]].st_size, []).append(paths)
    # Empty files are all alike, which tells the user nothing, so they are only counted.
    empty_files = len(by_size.pop(0, []))

    # No other file has the size of a group of one, so it cannot have a copy: it is not opened.
    found = compare([Group(same_size) for same_size in by_size.values() if len(same_size) > 1],
                    looked, job)
    copies = [c for group in found for c in group.copies]
    unreadable += [path for group in found for path in group.unreadable]

    def wasted(paths: list[str]) -> int:
        """The space the copies beyond the first use."""
        return looked[paths[0]].st_size * (len(paths) - 1)

    # The most space first. Each set stays keyed by the md5 of its content, and lists each file
    # by the path it was compared through.
    sets = [(md5, [paths[0] for paths in same]) for md5, same in copies]
    content_dupes = dict(sorted(sets, key=lambda s: wasted(s[1]), reverse=True))

    listed = {path for group in (*name_dupes.values(), *content_dupes.values()) for path in group}
    return {
        'name_duplicates': name_dupes,
        'content_duplicates': content_dupes,
        'files': {path: {'size': st.st_size, 'modified': st.st_mtime}
                  for path, st in looked.items() if path in listed},
        'unreadable': unreadable,
        'summary': {
            'name_dupe_files': sum(len(v) for v in name_dupes.values()),
            'name_dupe_groups': len(name_dupes),
            'content_dupe_files': sum(len(v) for v in content_dupes.values()),
            'content_dupe_groups': len(content_dupes),
            # Each path given counts once: here, in linked_files or in unreadable, unless it is
            # no plain file. A file whose every path went to unreadable is not checked.
            'files_checked': sum(1 for paths in paths_of if paths),
            # Up to: copies can share their blocks on the disk (APFS, Btrfs, XFS, ReFS).
            'wasted_bytes': sum(wasted(v) for v in content_dupes.values()),
            'empty_files': empty_files,
            'linked_files': sum(len(paths) - 1 for paths in paths_of if paths),
        }
    }


def _identity(st: os.stat_result) -> tuple[int, int, int, int, int] | None:
    """What all paths to the one file st describes have in common, or None when st cannot tell
    its file from another.

    Two paths to one file share its ctime. Outside Windows that is the time of the last change
    of the file, which no copy keeps, so a file system that gives two files one number cannot
    make a copy look like this. Windows gives the creation time instead, and robocopy or a
    restore keeps it. There, though, two names of one file always make st_nlink 2 or more, and
    the scan follows no link, so a file with one name is never reached twice. Elsewhere a bind
    mount can show one file at two paths with st_nlink 1.
    """
    if not st.st_ino:
        return None  # the file system gives its files no number
    if sys.platform == 'win32' and st.st_nlink < 2:
        return None
    return st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns


def _open(path: str) -> tuple[int, os.stat_result] | None:
    """path opened for reading, with its fstat, if it is still a plain file, else None.
    Raises OSError when it cannot be opened."""
    if os.name == 'nt' and file_stat(path) is None:
        return None
    fd = os.open(path, _OPEN_FLAGS)
    try:
        st = os.fstat(fd)
    except BaseException:
        os.close(fd)
        raise
    if not stat.S_ISREG(st.st_mode):
        os.close(fd)
        return None
    return fd, st


def _digest(path: str, then: os.stat_result, whole: bool, job: Watch,
            one_large: threading.Lock) -> str:
    """The md5 of all of a file (whole), or of its first and its last part. one_large is held while
    all of a large file is read (LARGE_FILE), but not while it is opened.

    then is what the one look at the file saw. Raises OSError when the file cannot be read, and
    when it is no longer the file that was looked at: gone, not a plain file, or of another
    size or modified time, before or after the read. So a file that changes between its parts
    and its full read, or while it is read, is not compared, and never ends up with copies of
    what it was.
    """
    opened = _open(path)
    if opened is None:
        raise _changed(path)  # gone, or a link or a folder took its place
    fd, now = opened
    try:
        _check_unchanged(now, then, path)
        h = hashlib.md5()
        size = then.st_size
        # Only as many bytes as the look saw, so that a file that keeps growing is not followed.
        spans = [(0, size)] if whole else [(0, PART_SIZE), (size - PART_SIZE, PART_SIZE)]
        with one_large if whole and size > LARGE_FILE else contextlib.nullcontext():
            for start, length in spans:
                job.check()  # it may have waited for one_large
                os.lseek(fd, start, os.SEEK_SET)
                for piece in _pieces(fd, length, path):
                    job.check()
                    h.update(piece)
        _check_unchanged(os.fstat(fd), then, path)  # an edit saved while it was read
        return h.hexdigest()
    finally:
        os.close(fd)


def _pieces(fd: int, length: int, path: str) -> Iterator[bytes]:
    """The next length bytes of fd, a piece at a time."""
    while length > 0:
        piece = os.read(fd, min(length, _CHUNK))
        if not piece:
            raise _changed(path)  # it ends sooner than it did
        yield piece
        length -= len(piece)


def _check_unchanged(now: os.stat_result, then: os.stat_result, path: str) -> None:
    if (now.st_size, now.st_mtime_ns) != (then.st_size, then.st_mtime_ns):
        raise _changed(path)


def _changed(path: str) -> OSError:
    return OSError(errno.EBUSY, "changed while it was compared", path)
