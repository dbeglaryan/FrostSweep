"""Files with the same name, and exact copies.

Copies are found in steps, so that a folder of large videos is not read end to end. Files of
different sizes cannot be copies, so only files that share a size with another file are read.
Of those, a small part of each is read first, and a file is read in full only when its parts
match another file's. The md5 of all of a file decides.
"""

from __future__ import annotations

import errno
import hashlib
import logging
import os
import stat
from collections.abc import Iterator
from typing import Any

from .safety import file_stat, fold

logger = logging.getLogger(__name__)

# A link that took a scanned file's place is not opened, and a pipe does not make the open
# wait. Windows has neither flag, so there _open looks at the file just before opening it.
_OPEN_FLAGS = (os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
               | getattr(os, 'O_NONBLOCK', 0))

# What is read of a file first: its start and its end. Two files of one size that are not
# copies usually differ there, in a header, or in an index or a tag that many formats keep at
# the end. A file no bigger than both parts together is read in full at once.
PART_SIZE = 64 * 1024
_CHUNK = 1024 * 1024  # how much a read of a whole file takes at a time


def file_hash(filepath: str, block_size: int = 65536) -> str | None:
    try:
        opened = _open(filepath)
        if opened is None:
            return None
        h = hashlib.md5()
        with open(opened[0], 'rb') as f:
            while True:
                data = f.read(block_size)
                if not data:
                    break
                h.update(data)
        return h.hexdigest()
    except (OSError, PermissionError) as e:
        logger.warning(f"Cannot hash file {filepath}: {e}")
        return None


def detect_duplicates(files: list[str]) -> dict[str, Any]:
    # Each file once: its first path, and what the one look at it saw.
    looked: dict[str, os.stat_result] = {}
    unreadable: list[str] = []
    seen: set[tuple[int, int, int, int, int]] = set()
    linked = 0

    def cannot_compare(path: str, e: OSError) -> None:
        logger.warning(f"Cannot compare {path}: {e}")
        unreadable.append(path)

    for path in files:
        try:
            st = file_stat(path, strict=True)
        except OSError as e:  # gone, or it cannot be looked at: the user is told
            cannot_compare(path, e)
            continue
        if st is None:
            continue  # a link or a folder took the file's place, so it is not compared
        if st.st_ino:  # 0: the file system gives its files no number
            # Another path to a file already seen, such as a hard link: removing it would free
            # nothing, so only the first path counts. Two paths to one file share its ctime,
            # and a copy gets its own, so a file system that reuses file numbers cannot make a
            # real copy look like this.
            same_file = (st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns, st.st_ctime_ns)
            if same_file in seen:
                linked += 1
                continue
            seen.add(same_file)
        looked[path] = st

    # Names the file system takes for one name are one group, shown as first spelled.
    by_name: dict[str, list[str]] = {}
    spelled: dict[str, str] = {}
    for path in looked:
        name = os.path.basename(path)
        by_name.setdefault(spelled.setdefault(fold(name), name), []).append(path)
    name_dupes = {k: v for k, v in by_name.items() if len(v) > 1}

    by_size: dict[int, list[str]] = {}
    for path, st in looked.items():
        by_size.setdefault(st.st_size, []).append(path)
    # Empty files are all alike, which tells the user nothing, so they are only counted.
    empty_files = len(by_size.pop(0, []))

    def alike(paths: list[str], whole: bool) -> list[tuple[str, list[str]]]:
        """The paths whose content (whole) or first and last parts have one md5, as (md5,
        paths), for each md5 that two or more share. A file that cannot be read is reported."""
        by_digest: dict[str, list[str]] = {}
        for path in paths:
            try:
                digest = _digest(path, looked[path], whole)
            except OSError as e:
                cannot_compare(path, e)
                continue
            by_digest.setdefault(digest, []).append(path)
        return [(digest, same) for digest, same in by_digest.items() if len(same) > 1]

    copies: list[tuple[str, list[str]]] = []
    for size, same_size in by_size.items():
        if len(same_size) < 2:
            continue  # no other file has this size, so it cannot have a copy: it is not opened
        if size <= 2 * PART_SIZE:
            copies += alike(same_size, whole=True)  # both parts would be all of it
        else:
            for _, same_parts in alike(same_size, whole=False):
                copies += alike(same_parts, whole=True)

    def wasted(paths: list[str]) -> int:
        """The space the copies beyond the first use."""
        return looked[paths[0]].st_size * (len(paths) - 1)

    # The most space first. Each group stays keyed by the md5 of its content.
    content_dupes = dict(sorted(copies, key=lambda c: wasted(c[1]), reverse=True))

    listed = {path for group in (*name_dupes.values(), *content_dupes.values()) for path in group}
    not_compared = set(unreadable)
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
            'files_checked': sum(1 for path in looked if path not in not_compared),
            # Up to: copies can share their blocks on the disk (APFS, Btrfs, XFS, ReFS).
            'wasted_bytes': sum(wasted(v) for v in content_dupes.values()),
            'empty_files': empty_files,
            'linked_files': linked,
        }
    }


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


def _digest(path: str, then: os.stat_result, whole: bool) -> str:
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
