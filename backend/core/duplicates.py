"""Files with the same name, and exact copies.

Copies are found in steps, so that a folder of large videos is not read end to end. Files of
different sizes cannot be copies, so only files that share a size with another file are read.
A small one is read in full at once. Of a bigger one, only the start and the end are read
first, and all of it only when those match another file's. The md5 of all of a file decides.
"""

from __future__ import annotations

import errno
import hashlib
import logging
import os
import stat
import sys
from collections.abc import Callable, Iterator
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


def file_hash(filepath: str, block_size: int = 65536,
              check: Callable[[], None] = lambda: None) -> str | None:
    """The md5 of a file, or None if it cannot be read. check is called before each block, and may
    raise to give up, so that Stop need not wait for the end of a large file."""
    try:
        opened = _open(filepath)
        if opened is None:
            return None
        h = hashlib.md5()
        with open(opened[0], 'rb') as f:
            while True:
                check()
                data = f.read(block_size)
                if not data:
                    break
                h.update(data)
        return h.hexdigest()
    except (OSError, PermissionError) as e:
        logger.warning(f"Cannot hash file {filepath}: {e}")
        return None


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

    # Only files that share their size are read. Each counts as done once it is known whether it
    # has a copy: a big file may be read twice, its parts and then all of it, but counts once.
    to_read = sum(len(same_size) for same_size in by_size.values() if len(same_size) > 1)
    done = 0

    def md5_of(paths: list[str], whole: bool) -> str | None:
        """The md5 of all of a file (whole), or of its parts, read through the first of its
        paths. One that cannot be read is reported and dropped, and the next takes its place."""
        while paths:
            job.at(done + 1, to_read, paths[0])
            try:
                return _digest(paths[0], looked[paths[0]], whole, job)
            except OSError as e:
                cannot_compare(paths.pop(0), e)
        return None

    def alike(group: list[list[str]], whole: bool) -> list[tuple[str, list[list[str]]]]:
        """The files of group whose content (whole) or parts have one md5, as (md5, files), for
        each md5 that two or more share."""
        nonlocal done
        by_md5: dict[str, list[list[str]]] = {}
        for paths in group:
            md5 = md5_of(paths, whole)
            if whole:
                done += 1
            if md5 is not None:
                by_md5.setdefault(md5, []).append(paths)
        return [(md5, same) for md5, same in by_md5.items() if len(same) > 1]

    copies: list[tuple[str, list[list[str]]]] = []
    for size, same_size in by_size.items():
        if len(same_size) < 2:
            continue  # no other file has this size, so it cannot have a copy: it is not opened
        if size <= SMALL_FILE:
            copies += alike(same_size, whole=True)
        else:
            groups = alike(same_size, whole=False)
            done += len(same_size) - sum(len(same_parts) for _, same_parts in groups)
            for _, same_parts in groups:
                copies += alike(same_parts, whole=True)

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


def _digest(path: str, then: os.stat_result, whole: bool, job: Watch = UNWATCHED) -> str:
    """The md5 of all of a file (whole), or of its first and its last part.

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
        for start, length in spans:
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
