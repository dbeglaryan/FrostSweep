"""The one way FrostSweep moves a file.

Promises: an existing file is never replaced, and a failed move leaves the source
where it was with no extra copy behind.
"""

from __future__ import annotations

import errno
import os
import shutil
import stat
import time
from collections.abc import Callable

from .safety import file_stat, is_junction, reserved_part

# POSIX rename replaces its target, so there we claim the name with an empty file first.
CLAIMS_NAMES = os.name != 'nt'

# Scratch copies start with this. They are never treated as the user's files.
PART_PREFIX = '.frostsweep-'


def safe_move(src: str, dst: str, part: str, on_copied: Callable[[], None] = lambda: None) -> None:
    """Move the file src to dst. Raise FileExistsError if dst is taken.

    part is a scratch path in dst's folder, used only when dst is on another drive. Then
    on_copied is called when the copy at part is complete, before it gets its name and src is
    deleted.
    """
    refuse_reserved(src)
    refuse_reserved(dst)
    if stat.S_ISDIR(os.lstat(src).st_mode):  # a link is moved as itself, never looked through
        raise IsADirectoryError(errno.EISDIR, "is a folder, not a file", src)
    try:
        rename_exclusive(src, dst)
    except OSError as e:
        # Copy only for a real cross-drive move. Any other error (file open, access
        # denied, name taken) means: do nothing and report it.
        if e.errno != errno.EXDEV:
            raise
        _move_across_drives(src, dst, part, on_copied)


def refuse_reserved(path: str) -> None:
    """Raise if Windows would read path as another file or a device: to it 'invoice.' is
    'invoice'. Check before any abspath, lstat or open of the path, because each of them would
    already act on the other file."""
    if reserved_part(path):
        raise OSError(errno.EINVAL, "a name Windows reserves. It was left where it is.", path)


def rename_exclusive(src: str, dst: str) -> None:
    if not CLAIMS_NAMES:
        os.rename(src, dst)  # Windows refuses to replace an existing name
        return
    os.close(os.open(dst, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
    try:
        os.replace(src, dst)
    except BaseException:
        discard_claim(dst)
        raise


def _move_across_drives(src: str, dst: str, part: str, on_copied: Callable[[], None]) -> None:
    before = os.lstat(src)
    if getattr(before, 'st_flags', 0) & (stat.UF_IMMUTABLE | stat.SF_IMMUTABLE):
        # Locked in Finder. The copy would be locked too, and we could not remove it.
        raise PermissionError(errno.EPERM, "locked", src)
    discard(part)
    try:
        if os.path.islink(src):
            os.symlink(os.readlink(src), part)
        else:
            shutil.copy2(src, part)  # on Windows this also keeps the "from the internet" mark
            os.chmod(part, stat.S_IREAD | stat.S_IWRITE)  # a read-only file cannot be flushed
            with open(part, 'r+b') as f:
                os.fsync(f.fileno())
            shutil.copystat(src, part)
            _check_unchanged(src, before)
            if os.path.getsize(part) != before.st_size:
                raise OSError(errno.EIO, "the copy has the wrong size", src)
        on_copied()  # first, so that a crash never leaves a named copy that nothing tells of
        rename_exclusive(part, dst)
        sync_folder(os.path.dirname(dst))
    except BaseException:
        discard(part)
        raise
    # From here a complete, flushed copy exists, so the source may go.
    try:
        _check_unchanged(src, before)  # the flushes above take time; an edit may have been saved
        _unlink(src)
    except OSError:
        if os.path.lexists(src):
            discard(dst)
            raise


def _check_unchanged(src: str, before: os.stat_result) -> None:
    after = os.lstat(src)
    if (after.st_size, after.st_mtime_ns) != (before.st_size, before.st_mtime_ns):
        raise OSError(errno.EBUSY, "changed while it was being copied", src)


def is_here(path: str) -> bool:
    """Whether anything is at path. Raises OSError when the system does not say, as for a folder
    that this account may not read now. os.path.lexists would answer no there, and a file that is
    still in it would count as gone."""
    try:
        os.lstat(path)
        return True
    except (FileNotFoundError, NotADirectoryError, ValueError):  # ValueError: no path at all
        return False


def sync_folder(path: str) -> None:
    """Make new names in a folder survive power loss. Windows has no such call for folders."""
    if os.name == 'nt':
        return
    try:
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError:
        pass  # some file systems do not support it


def _unlink(path: str) -> None:
    try:
        os.unlink(path)
    except PermissionError:
        mode = os.lstat(path).st_mode
        if os.name != 'nt' or mode & stat.S_IWRITE:
            raise
        os.chmod(path, stat.S_IWRITE)  # Windows will not delete a read-only file
        try:
            os.unlink(path)
        except OSError:
            os.chmod(path, mode)
            raise


def discard(path: str) -> None:
    """Delete one of our own files if it is there. Never raises."""
    for wait in (0.05, 0.1, 0.2, 0):
        try:
            if os.path.lexists(path):
                _unlink(path)
            return
        except OSError:
            time.sleep(wait)  # a virus scanner often holds a new file for a moment


def discard_claim(path: str) -> None:
    """Delete the empty file left by a claim that was not used. A link that has taken the name
    is not ours: it is neither looked through nor deleted."""
    if not CLAIMS_NAMES:
        return
    st = file_stat(path)
    if st is not None and st.st_size == 0:
        discard(path)


def real_location(path: str) -> str:
    """Where path really leads, links resolved, in a form that compares as the system does."""
    return os.path.normcase(os.path.realpath(path))


def remove_empty_dirs(folders: list[str], made_at: dict[str, str] | None = None) -> list[str]:
    """Remove folders a run made, newest first, while they are empty. Return the ones that stay.

    made_at maps each folder to its real_location() when the run made it. A folder that leads
    somewhere else now has a link or junction above it, so it is not the folder the run made.
    Without made_at only the folder itself is checked. rmdir refuses a folder that holds
    anything, so nothing else can be lost.
    """
    kept: list[str] = []
    for folder in reversed(folders):
        try:
            # On Windows rmdir would remove a link or junction even when its target is full,
            # and one put in place of the folder is not the folder the run made.
            if (os.path.islink(folder) or is_junction(folder)
                    or (made_at is not None and made_at.get(folder) != real_location(folder))):
                kept.append(folder)
            else:
                os.rmdir(folder)
        except FileNotFoundError:
            pass
        except (OSError, ValueError):
            kept.append(folder)
    return kept[::-1]


def explain(e: Exception) -> str:
    """A short reason a person can act on."""
    if getattr(e, 'winerror', None) in (32, 33):
        return "in use by another program. It was left where it is."
    if isinstance(e, PermissionError):
        return "access denied. It was left where it is."
    if isinstance(e, OSError) and e.strerror:
        return e.strerror
    return str(e)
