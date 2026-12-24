"""Folders a cloud service keeps in sync: OneDrive, Dropbox, iCloud Drive and others.

A file moved from inside one of these folders to a place outside it is gone from the cloud
copy and from the user's other devices. The plan says so for each such file; it never stops
the move. Everything here only reads: the registry, environment variables, the services' own
small settings files, and the entries of the folders themselves, looked at without following
a link.
"""

from __future__ import annotations

import itertools
import json
import os
import stat
import sys
from collections.abc import Callable, Iterable, Mapping
from typing import NamedTuple

from . import safety

ONEDRIVE_ACCOUNTS = r'Software\Microsoft\OneDrive\Accounts'
ONEDRIVE_VARIABLES = ('ONEDRIVE', 'ONEDRIVECONSUMER', 'ONEDRIVECOMMERCIAL')
MAX_INFO_BYTES = 64 * 1024  # Dropbox's info.json is a few hundred bytes

# ~/Library/CloudStorage/<Service>-<account>: the part before the dash names the service.
_CLOUD_STORAGE_SERVICES = {
    'onedrive': 'OneDrive', 'dropbox': 'Dropbox', 'googledrive': 'Google Drive', 'box': 'Box',
}

if sys.platform == 'win32':
    _READ_FLAGS = os.O_RDONLY | os.O_BINARY
else:
    # As sniff reads first bytes: refuse a link that took the file's place after the lstat,
    # never wait for a writer on a pipe, and never become the owner of a terminal.
    _READ_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY


class SyncRoot(NamedTuple):
    """A folder that a cloud service keeps in sync."""
    service: str  # as people know it: 'OneDrive', 'Dropbox', 'iCloud Drive'
    folder: str  # as the service or the system names it
    # Other spellings of the same folder. Paths are compared as written, never by following a
    # link, so each way to reach the folder is a spelling of its own: with the links above it
    # resolved, as the folder chosen for sorting is, and, for a folder that is itself a link,
    # where that link leads.
    also: tuple[str, ...] = ()


def find_sync_roots(
    env: Mapping[str, str] | None = None,
    home: str | None = None,
    read_registry: Callable[[], Iterable[str]] | None = None,
    *,
    platform: str | None = None,
) -> list[SyncRoot]:
    """Every synced folder on this computer, each once.

    env, home (%USERPROFILE% on Windows), the registry reader and the platform can all be
    replaced, so tests never read this computer's own settings. A source that is missing or
    broken is skipped without a word: the note is a courtesy and must never stop a plan.
    """
    env = os.environ if env is None else env
    home = os.path.expanduser('~') if home is None else home
    platform = sys.platform if platform is None else platform
    if platform == 'win32':
        found = _windows(env, home, read_registry or _onedrive_folders)
    elif platform == 'darwin':
        found = _macos(home)
    else:
        found = _dropbox(os.path.join(home, '.dropbox', 'info.json'))
    return _existing(found)


def leaving_check(roots: Iterable[SyncRoot]) -> Callable[[str, str], str | None]:
    """Build one check for a whole plan: check(source, target) is the service whose synced
    folder holds the file at source but not target, or None.

    Paths are compared as written, with the system's case rules, at folder boundaries:
    C:/OneDrive2 is not inside C:/OneDrive. A source needs no resolving: it lies below the
    folder being sorted, which the API resolves, and the scan enters no link. A target inside
    the synced folder counts as outside it when a link is on its way there from the synced
    folder: the service does not follow it, and where it leads is not looked at. A target
    outside counts as outside, also when a link there leads back in.
    """
    return _Leaving(roots)


def leaves_sync_root(src: str, dst: str, roots: Iterable[SyncRoot]) -> str | None:
    """The service whose synced folder holds src but not dst, or None. For a whole plan, use
    one leaving_check, which works out each folder only once."""
    return leaving_check(roots)(src, dst)


def count_leaving(moves: Iterable[tuple[str, str]], roots: Iterable[SyncRoot]) -> dict[str, int]:
    """How many (src, dst) moves take a file out of each service's folder, most first."""
    check = leaving_check(roots)
    return count_services(check(src, dst) for src, dst in moves)


def count_services(services: Iterable[str | None]) -> dict[str, int]:
    """How many times each service is named, most first, then by name. None counts nowhere."""
    counts: dict[str, int] = {}
    for service in services:
        if service:
            counts[service] = counts.get(service, 0) + 1
    return dict(sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])))


def leaving_warning(counts: Mapping[str, int]) -> str | None:
    """The one line the plan header shows, or None when no file leaves a synced folder.

    "12 files will move out of your OneDrive folder. OneDrive will remove them from the cloud
    and your other devices."
    """
    services = sorted((s for s, n in counts.items() if n > 0), key=lambda s: (-counts[s], s))
    if not services:
        return None
    total = sum(counts[s] for s in services)
    names = _joined(services)
    files, them = ('1 file', 'it') if total == 1 else (f'{total} files', 'them')
    folders = 'folder' if len(services) == 1 else 'folders'
    return (f"{files} will move out of your {names} {folders}. "
            f"{names} will remove {them} from the cloud and your other devices.")


def sync_root_of(path: str, roots: Iterable[SyncRoot]) -> SyncRoot | None:
    """The innermost synced folder that holds path, a file or a folder, or None.

    path is compared as written, against every spelling of each synced folder: the folder
    chosen for sorting is resolved already.
    """
    key = safety._key(path)
    best: tuple[int, SyncRoot] | None = None
    for root in roots:
        for spelling in _spellings_of(root):
            root_key = safety._key(spelling)
            if safety._within(key, root_key) and (best is None or len(root_key) > best[0]):
                best = (len(root_key), root)
    return best[1] if best is not None else None


class _Leaving:
    """leaving_check's check. Each folder is keyed once, and each way from a synced folder to
    a destination inside it is looked at once, so a plan costs a few lookups per folder, not
    per file."""

    def __init__(self, roots: Iterable[SyncRoot]) -> None:
        keyed: list[tuple[str, list[tuple[str, str]]]] = []
        for root in roots:
            spellings = [(safety._key(p), p) for p in _spellings_of(root)]
            if spellings:
                keyed.append((root.service, spellings))
        self._roots = keyed
        self._keys: dict[str, str] = {}
        self._moves: dict[tuple[str, str], str | None] = {}
        self._links: dict[tuple[str, str], bool] = {}

    def __call__(self, source: str, target: str) -> str | None:
        if not self._roots:
            return None  # the usual case: no cloud service, no lookups at all
        # A file is inside a synced folder exactly when its folder is, so only folders are
        # compared. The file itself is never looked at: it may exist only in the cloud.
        move = (os.path.dirname(source), os.path.dirname(target))
        if move not in self._moves:
            self._moves[move] = self._leaving(*move)
        return self._moves[move]

    def _key(self, folder: str) -> str:
        key = self._keys.get(folder)
        if key is None:
            key = self._keys[folder] = safety._key(folder or os.curdir)
        return key

    def _leaving(self, src_folder: str, dst_folder: str) -> str | None:
        src, dst = self._key(src_folder), self._key(dst_folder)
        holding: list[tuple[int, str, list[tuple[str, str]]]] = []
        for service, spellings in self._roots:
            depth = max((len(key) for key, _ in spellings if safety._within(src, key)),
                        default=-1)
            if depth >= 0:
                holding.append((depth, service, spellings))
        # Innermost first: of two nested synced folders, the inner one is the one the file is
        # in. Measured by the spelling that holds the source, as a folder may have several.
        holding.sort(key=lambda h: h[0], reverse=True)
        for _, service, spellings in holding:
            inside = next((p for key, p in spellings if safety._within(dst, key)), None)
            if inside is None or self._link_on_the_way(inside, dst_folder):
                return service
        return None

    def _link_on_the_way(self, root: str, folder: str) -> bool:
        """True when a part of folder below root is a link. A few lstats, from root down, that
        never follow the link they find; parts the run has yet to make are no links."""
        way = (root, folder)
        if way not in self._links:
            self._links[way] = safety.link_below(root, folder) is not None
        return self._links[way]


# --- Where each system keeps them ---

def _windows(
    env: Mapping[str, str], home: str, read_registry: Callable[[], Iterable[str]],
) -> list[tuple[str, str]]:
    names = {k.upper(): v for k, v in env.items()}  # Windows ignores the case of variable names
    found = [('OneDrive', p) for p in _registry_folders(read_registry)]
    found += [('OneDrive', names.get(v, '')) for v in ONEDRIVE_VARIABLES]
    for var in ('APPDATA', 'LOCALAPPDATA'):
        if names.get(var):
            found += _dropbox(os.path.join(names[var], 'Dropbox', 'info.json'))
    found.append(('iCloud Drive', os.path.join(home, 'iCloudDrive')))
    return found


def _macos(home: str) -> list[tuple[str, str]]:
    storage = os.path.join(home, 'Library', 'CloudStorage')
    found = [(_service(name), os.path.join(storage, name)) for name in _folders_in(storage)]
    icloud = os.path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')
    found.append(('iCloud Drive', icloud))
    # With "Desktop & Documents Folders" on, iCloud Drive holds links to the real folders.
    # Where they lead is read from the links themselves, and the folders are then looked at
    # as every other one is.
    for name in ('Desktop', 'Documents'):
        target = _link_target(os.path.join(icloud, name))
        if target is not None:
            found.append(('iCloud Drive', target))
    # Dropbox versions from before File Provider keep their folder in the home folder.
    found += _dropbox(os.path.join(home, '.dropbox', 'info.json'))
    return found


def _registry_folders(read: Callable[[], Iterable[str]]) -> list[str]:
    try:
        return [p for p in read() if isinstance(p, str)]
    except (OSError, ValueError):
        return []


def _dropbox(info: str) -> list[tuple[str, str]]:
    """Every account folder in Dropbox's info.json: {"personal": {"path": ...}, "business": ...}."""
    raw = _read_small(info)
    if raw is None:
        return []
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError):
        return []
    if not isinstance(data, dict):
        return []
    return [('Dropbox', account['path']) for account in data.values()
            if isinstance(account, dict) and isinstance(account.get('path'), str)]


def _read_small(path: str) -> bytes | None:
    """The first MAX_INFO_BYTES of the regular file at path, or None.

    Never through a link and never a cloud-only file: the file is looked at with lstat before
    it is opened, and once more when it is open, where another file in its place since then
    shows a number of its own. Outside Windows the open refuses a link as well.
    """
    if not _is_full_path(path) or safety.reserved_part(path):
        return None  # '~/.dropbox/info.json' when no home folder is known: not the working folder
    st = safety.file_stat(path)
    if st is None or safety.is_cloud_only(st):
        return None
    try:
        fd = os.open(path, _READ_FLAGS)
    except (OSError, ValueError):
        return None
    try:
        with open(fd, 'rb', closefd=False) as f:
            if not os.path.samestat(st, os.fstat(fd)):
                return None
            return f.read(MAX_INFO_BYTES)
    except OSError:
        return None
    finally:
        os.close(fd)


def _folders_in(path: str) -> list[str]:
    """The names of the real folders in path, which must be a real folder itself. Each entry is
    judged by its own lstat: a link is never followed, not even to see whether it leads to a
    folder."""
    if not _real_folder(path):
        return []
    names: list[str] = []
    try:
        with os.scandir(path) as it:
            for entry in it:
                if entry.name.startswith('.'):
                    continue
                try:
                    st = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                if stat.S_ISDIR(st.st_mode) and not safety.is_link(st):
                    names.append(entry.name)
    except OSError:
        return []
    return sorted(names)


def _service(folder: str) -> str:
    """'OneDrive-Personal' is OneDrive's folder and 'GoogleDrive-me@example.com' Google Drive's."""
    service = folder.split('-', 1)[0]
    return _CLOUD_STORAGE_SERVICES.get(service.lower(), service or folder)


def _existing(found: Iterable[tuple[str, str]]) -> list[SyncRoot]:
    """The folders that are there, each once: a service often reports one folder twice, and
    two services may report one folder by two spellings."""
    roots: list[SyncRoot] = []
    seen: set[str] = set()
    for service, path in found:
        spellings = _spellings(path)
        keys = [safety._key(p) for p in spellings]
        if not spellings or any(k in seen for k in keys):
            continue
        seen.update(keys)
        roots.append(SyncRoot(service, spellings[0], tuple(spellings[1:])))
    return roots


def _spellings(path: str) -> list[str]:
    """The folder at path as written, then the other ways it is reached, or [] when no folder
    is there. Looked at with lstat, so a link is never followed.

    A real folder may lie below a link, such as a home folder moved to another drive with a
    junction, or /home on some Linux systems: with the links above it resolved, it reads as a
    folder chosen for sorting does, because the API resolves that folder. Resolving follows
    only those links above it, as the check of protected folders resolves the system's own.
    A folder that is itself a link counts by its own spelling and by where it leads, as the
    link says. What it leads to is never looked at.
    """
    if not _is_full_path(path) or safety.reserved_part(path):
        return []  # before the lstat: Windows would look at the folder it reads the name as
    path = os.path.normpath(path)
    try:
        st = os.lstat(path)
    except (OSError, ValueError):
        return []
    if safety.is_link(st):
        target = _link_target(path)
        return _unique([path] if target is None else [path, target])
    if not stat.S_ISDIR(st.st_mode):
        return []
    return _unique([path, _resolved(path)])


def _spellings_of(root: SyncRoot) -> list[str]:
    return [p for p in (root.folder, *root.also) if _is_full_path(p)]


def _unique(paths: list[str]) -> list[str]:
    """paths without those that read as an earlier one, as the system compares paths."""
    seen: set[str] = set()
    kept: list[str] = []
    for path in paths:
        key = safety._key(path)
        if key not in seen:
            seen.add(key)
            kept.append(path)
    return kept


def _real_folder(path: str) -> bool:
    """A folder at path itself, by its own lstat: not a link to one."""
    if not _is_full_path(path) or safety.reserved_part(path):
        return False
    try:
        st = os.lstat(path)
    except (OSError, ValueError):
        return False
    return stat.S_ISDIR(st.st_mode) and not safety.is_link(st)


def _link_target(path: str) -> str | None:
    """Where the link at path leads, as the link says, or None if path is no link. Read from
    the link itself: what it leads to is not looked at."""
    if not _is_full_path(path) or safety.reserved_part(path):
        return None
    try:
        if not safety.is_link(os.lstat(path)):
            return None
        target = _short_form(os.readlink(path))
    except (OSError, ValueError):
        return None
    if safety.reserved_part(target):
        return None  # it would read as another folder than the one the link names
    # A relative target is relative to the folder the link is in.
    return os.path.normpath(os.path.join(os.path.dirname(path), target))


def _short_form(path: str) -> str:
    """Windows gives a junction's target in its long form, '\\\\?\\C:\\Users', which names the
    same folder as 'C:\\Users', the way people write it. A target with something Windows would
    read otherwise in it is then refused by reserved_part."""
    if os.name == 'nt' and path[:4] == '\\\\?\\':
        if path[5:6] == ':':
            return path[4:]
        if path[4:8].upper() == 'UNC\\':
            return '\\' + path[7:]
    return path


def _resolved(path: str) -> str:
    """The path with links resolved, or as given when that fails.

    Windows' realpath passes on every error outside the few it expects (a missing file, a drive
    with no disk), and the note must never stop a plan.
    """
    try:
        return os.path.realpath(path)
    except (OSError, ValueError):
        return path


def _is_full_path(path: str) -> bool:
    # A blank or relative path would mean the working folder. Older Pythons also call
    # '\\folder' absolute on Windows, though it depends on the current drive.
    return ('\0' not in path and os.path.isabs(path)
            and (os.name != 'nt' or bool(os.path.splitdrive(path)[0])))


def _joined(names: list[str]) -> str:
    """'A', 'A and B', 'A, B and C'."""
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"


if sys.platform == 'win32':
    import winreg

    def _onedrive_folders() -> list[str]:
        """The UserFolder of every OneDrive account. The keys are opened for reading only."""
        try:
            accounts = winreg.OpenKey(winreg.HKEY_CURRENT_USER, ONEDRIVE_ACCOUNTS, 0,
                                      winreg.KEY_READ)
        except OSError:
            return []  # OneDrive was never set up
        folders: list[str] = []
        with accounts:
            for n in itertools.count():
                try:
                    name = winreg.EnumKey(accounts, n)
                except OSError:
                    break  # no more accounts
                try:
                    with winreg.OpenKey(accounts, name, 0, winreg.KEY_READ) as account:
                        value, kind = winreg.QueryValueEx(account, 'UserFolder')
                except OSError:
                    continue  # an account that is not signed in has no folder
                if kind == winreg.REG_EXPAND_SZ and isinstance(value, str):
                    value = winreg.ExpandEnvironmentStrings(value)
                if kind in (winreg.REG_SZ, winreg.REG_EXPAND_SZ) and isinstance(value, str):
                    folders.append(value)
        return folders
else:
    def _onedrive_folders() -> list[str]:
        return []  # only Windows keeps OneDrive's accounts in a registry
