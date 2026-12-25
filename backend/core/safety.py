"""What FrostSweep must leave alone: protected folders, whole units and unsafe files.

One place for the rules, so scan, preview, organize and duplicates cannot disagree.
"""

from __future__ import annotations

import os
import re
import stat
import sys
import tempfile
import unicodedata
from collections.abc import Callable

# A folder that directly holds one of these is a unit: it moves whole or not at all.
PROJECT_MARKERS = frozenset({
    '.git', '.hg', '.svn', 'package.json', 'pyproject.toml', 'setup.py', 'pyvenv.cfg',
    'cargo.toml', 'go.mod', 'pom.xml', 'build.gradle', 'build.gradle.kts',
    'cmakelists.txt', 'composer.json', 'gemfile',
})
PROJECT_MARKER_SUFFIXES = ('.sln', '.csproj', '.vcxproj', '.xcodeproj', '.uproject')
UNIT_DIR_NAMES = frozenset({'node_modules', '.git', '.hg', '.svn'})
BUNDLE_SUFFIXES = (
    '.app', '.framework', '.bundle', '.xcodeproj', '.download',
    # macOS shows these folders as one document or one media library.
    '.photoslibrary', '.imovielibrary', '.fcpbundle', '.logicx', '.band', '.rtfd',
    '.pages', '.numbers', '.key', '.musiclibrary', '.tvlibrary',
    # Older macOS installer packages are folders too. A .pkg file is sorted as an installer.
    '.pkg', '.mpkg',
)

# Unfinished downloads and lock files. '.frostflow.part' is covered by '.part'.
PARTIAL_SUFFIXES = (
    '.crdownload', '.part', '.partial', '.download', '.opdownload', '.ytdl', '.aria2',
    '.!ut', '.!qb', '.tmp',
)

# Not all of these names exist in the stat module on every Python we support.
_ATTR_HIDDEN = 0x2
_ATTR_SYSTEM = 0x4
_ATTR_DIRECTORY = 0x10
_ATTR_CLOUD = 0x1000 | 0x40000 | 0x400000  # OFFLINE, RECALL_ON_OPEN, RECALL_ON_DATA_ACCESS
_TAG_MOUNT_POINT = 0xA0000003              # NTFS junction or mounted volume
_TAG_NAME_SURROGATE = 0x20000000           # the reparse point stands for another place
_SF_DATALESS = 0x40000000                  # macOS: content is only in the cloud

# A listing returns names that Win32 then reads as other names: 'invoice.' opens 'invoice',
# and 'NUL' opens a device. Inside a folder Windows 11 still reads NUL as a device, and
# Windows 10 and older also read 'aux.pdf' or 'com1.txt' as devices. Leaving a file alone is
# safe and moving the wrong one is not, so the older, wider rule applies everywhere.
_DEVICE_NAMES = frozenset(
    {'CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$'}
    | {f'{port}{n}' for port in ('COM', 'LPT') for n in '0123456789\u00b9\u00b2\u00b3'})
_UNUSABLE_IN_NAMES = re.compile(r'[\x00-\x1f<>:"/\\|?*]')
# Whatever could make a part of a path one that Win32 rewrites: an unusable character, or a
# dot or space at the end of a part. A path with none of these needs no look at each part.
# Keep the characters in step with _UNUSABLE_IN_NAMES (the separators aside).
_MAYBE_REWRITTEN = re.compile(r'[\x00-\x1f<>:"|?*]|[. ](?=[\\/]|$)')

_WINDOWS_ROOT_DIRS = frozenset({
    'windows', 'windows.old', 'program files', 'program files (x86)', 'programdata',
    '$recycle.bin', 'system volume information',
})


# --- Protected folders ---

def fold(path: str) -> str:
    """A path or name in the form the file system compares it, so equal names get equal keys.

    Windows and macOS ignore case by default. APFS and HFS+ also treat the composed and the
    decomposed form of an accented letter as one name. NTFS keeps those forms apart, and keeps
    'ss' apart from the sharp s, so Windows only lower-cases. Linux compares names as they are.
    """
    if sys.platform == 'darwin':
        return unicodedata.normalize('NFC', path).lower()
    if sys.platform == 'win32':
        return path.lower()
    return path


def _key(path: str) -> str:
    """Comparable form of a path."""
    if os.name == 'nt':
        slashed = path.replace('/', '\\')
        # The long forms of a drive path and of \\server\share. Drop the prefix before
        # normpath, which leaves such a path as it is on older Pythons, '..' included. Those
        # Pythons also take '\\?\UNC' for the drive, which hides the folder names after it.
        if slashed[:4] in ('\\\\?\\', '\\\\.\\'):
            if slashed[5:6] == ':':
                path = slashed[4:]
            elif slashed[4:8].upper() == 'UNC\\':
                path = '\\' + slashed[7:]
    return fold(os.path.normcase(os.path.normpath(path)))


def _within(path: str, parent: str) -> bool:
    """Both arguments must come from _key(). True when path is parent or below it."""
    return path == parent or path.startswith(parent.rstrip(os.sep) + os.sep)


def _real_key(path: str) -> str:
    return _key(os.path.realpath(path))


def protected_roots() -> list[str]:
    home = os.path.expanduser('~')
    if os.name == 'nt':
        found = [os.environ.get(v, '') for v in (
            'SYSTEMROOT', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
            'PROGRAMDATA', 'APPDATA', 'LOCALAPPDATA',
        )]
        found += [r'C:\Windows', os.path.join(home, 'AppData')]
    elif sys.platform == 'darwin':
        found = ['/System', '/Library', '/Applications', '/bin', '/sbin', '/usr', '/etc',
                 '/var', '/opt', '/dev', '/cores', os.path.join(home, 'Library')]
    else:
        found = ['/bin', '/sbin', '/lib', '/lib64', '/usr', '/etc', '/var', '/opt',
                 '/boot', '/proc', '/sys', '/dev', '/snap']
    return sorted({_real_key(p) for p in found if p})


def protection_check(resolve: bool = True) -> Callable[[str], bool]:
    """Build one check from the current environment. Reuse it for a whole walk.

    resolve=False compares each path as given and never follows a link. Use it only for paths
    with no link in them, such as the paths a walk that never enters a link builds below a
    resolved folder.
    """
    roots = protected_roots()
    # Temp and (on some Linux systems) home legitimately sit inside a protected folder.
    allowed = [_real_key(tempfile.gettempdir()), _real_key(os.path.expanduser('~'))]
    if sys.platform == 'darwin':
        # iCloud Drive, OneDrive, Google Drive and Dropbox keep the user's own files here.
        allowed += [_real_key(os.path.expanduser(p)) for p in (
            '~/Library/Mobile Documents/com~apple~CloudDocs', '~/Library/CloudStorage')]
    elif os.name != 'nt':
        allowed.append(_real_key('/mnt'))  # a link to /var/mnt on some Linux systems

    def check(path: str) -> bool:
        key = _real_key(path) if resolve else _key(path)
        if os.name == 'nt':
            first = os.path.splitdrive(key)[1].strip('\\').split('\\')[0]
            if first in _WINDOWS_ROOT_DIRS:
                return True
        return any(
            _within(key, root)
            and not any(a != root and _within(a, root) and _within(key, a) for a in allowed)
            for root in roots
        )
    return check


def is_protected(path: str, resolve: bool = True) -> bool:
    """True when path is a system, program or app data folder, or lies inside one.

    resolve=False compares path as written and never follows a link in it.
    """
    return protection_check(resolve)(path)


def source_refusal(folder: str) -> str | None:
    """Reason a folder may not be organized at all, or None when it is fine."""
    if is_protected(folder):
        return f"'{folder}' is a system, program or app data folder, so FrostSweep will not touch it."
    key = _real_key(folder)
    if key == _key(os.path.abspath(os.sep)) and os.name != 'nt':
        return "The root of the disk cannot be organized. Choose a folder inside it."
    inner = [(os.path.expanduser('~'), 'your home folder')]
    if os.name == 'nt':
        inner.insert(0, (os.environ.get('SYSTEMROOT', r'C:\Windows'), 'Windows'))
    for path, what in inner:
        inner_key = _real_key(path)
        if inner_key != key and _within(inner_key, key):
            return f"'{folder}' holds {what}. Choose a folder inside it."
    return None


# --- Units that must stay whole ---

def project_marker(names: list[str]) -> str | None:
    """The first name that marks its folder as a project, or None."""
    for name in names:
        low = name.lower()
        if low in PROJECT_MARKERS or low.endswith(PROJECT_MARKER_SUFFIXES):
            return name
    return None


def is_portable_app(names: list[str]) -> bool:
    lows = [n.lower() for n in names]
    return any(n.endswith('.exe') for n in lows) and any(n.endswith('.dll') for n in lows)


def is_unit_name(name: str) -> bool:
    low = name.lower()
    return low in UNIT_DIR_NAMES or low.endswith(BUNDLE_SUFFIXES)


# --- Single entries ---

def is_link(st: os.stat_result) -> bool:
    """Symlink, NTFS junction or other Windows link. st describes the entry, never its target.

    Cloud files use reparse tags that do not stand for another place, so they are not links.
    """
    return stat.S_ISLNK(st.st_mode) or bool(getattr(st, 'st_reparse_tag', 0) & _TAG_NAME_SURROGATE)


def is_folder_link(st: os.stat_result) -> bool:
    """A link that Windows opens as a folder: a junction, or a symlink made for a folder.

    A POSIX link has no kind of its own. Finding out means following it, which can reach a
    network share or hang on a dead mount, so such a link is counted as a file.
    """
    return bool(getattr(st, 'st_file_attributes', 0) & _ATTR_DIRECTORY)


EntryId = tuple[int, int, bool, bool]


def entry_id(st: os.stat_result) -> EntryId:
    """Which entry st describes. A folder swapped for a link, or for another folder, has another
    id, also when the path to it reads the same."""
    return st.st_dev, st.st_ino, is_link(st), stat.S_ISDIR(st.st_mode)


def file_stat(path: str, *, strict: bool = False) -> os.stat_result | None:
    """The file's own metadata if it is still a regular file, else None. Never follows a link,
    so a link that has taken a scanned file's place since the scan is not looked through.

    strict=True raises the OSError of a path that cannot be looked at, or is gone, so that the
    caller can tell the user. A link, or anything else that is not a plain file, is still None.
    """
    try:
        st = os.lstat(path)
    except OSError:
        if strict:
            raise
        return None
    return st if stat.S_ISREG(st.st_mode) and not is_link(st) else None


def link_below(folder: str, path: str) -> str | None:
    """The first part of path below folder that is a link, or None. None also when path is
    not below folder. Looks at each part with lstat, from folder down, so it never follows the
    link it finds."""
    top = _key(folder)
    if not _within(_key(path), top):
        return None  # without a look: a run asks this before every move, mostly of such paths
    current = os.path.normpath(path)
    names: list[str] = []
    while _key(current) != top:
        current, name = os.path.split(current)
        if not name:
            return None  # reached the top of the disk without meeting folder
        names.append(name)
    for name in reversed(names):
        current = os.path.join(current, name)
        try:
            st = os.lstat(current)
        except (OSError, ValueError):
            return None  # a part that does not exist yet, or cannot, is not a link
        if is_link(st):
            return current
    return None


def is_reserved_name(name: str) -> bool:
    """True on Windows when Win32 would read name as another name or a device, or cannot use it.

    POSIX has no such rule: there 'invoice.' is an ordinary name.
    """
    return sys.platform == 'win32' and _win32_reserved(name)


def reserved_part(path: str) -> str | None:
    """The first part of path that Win32 would read as another name, or None. None off Windows.

    A device name counts only as the last part: 'Other\\PRN\\a.prn' is a file in a folder.
    """
    if sys.platform != 'win32':
        return None
    rest = os.path.splitdrive(path)[1]
    last = rest[max(rest.rfind('\\'), rest.rfind('/')) + 1:]
    if not _MAYBE_REWRITTEN.search(rest) and not is_device_name(last):
        return None  # nearly every path: one search instead of a look at each part
    *folders, name = re.split(r'[\\/]', rest)
    for part in folders:
        if _win32_rewrites(part):
            return part
    return name if _win32_reserved(name) else None


def _win32_rewrites(part: str) -> bool:
    """Win32 drops trailing dots and spaces, and cannot use some characters at all."""
    return part not in ('', '.', '..') and (
        part[-1:] in ('.', ' ') or bool(_UNUSABLE_IN_NAMES.search(part)))


def _win32_reserved(name: str) -> bool:
    return _win32_rewrites(name) or is_device_name(name)


def is_device_name(name: str) -> bool:
    """True when Windows opens a device for name, alone or before an extension: 'AUX', 'com1.txt'.
    The rule table gives a folder named like this a safer name, on every system."""
    return name.partition('.')[0].rstrip(' ').upper() in _DEVICE_NAMES


def is_junction(path: str) -> bool:
    return getattr(os.lstat(path), 'st_reparse_tag', 0) == _TAG_MOUNT_POINT


def is_hidden_dir(name: str, st: os.stat_result) -> bool:
    # The system attribute alone is normal on folders with a custom icon or name.
    return name.startswith('.') or bool(getattr(st, 'st_file_attributes', 0) & _ATTR_HIDDEN)


def is_system_file(st: os.stat_result) -> bool:
    """Windows marks this file as part of the system, such as desktop.ini. file_skip_reason
    counts it as hidden; this tells the two apart for the code a plan shows."""
    return bool(getattr(st, 'st_file_attributes', 0) & _ATTR_SYSTEM)


def is_cloud_only(st: os.stat_result) -> bool:
    """True when the content of the file st describes is only in the cloud: OneDrive, iCloud
    and similar services download it as soon as it is opened."""
    return bool(getattr(st, 'st_file_attributes', 0) & _ATTR_CLOUD
                or getattr(st, 'st_flags', 0) & _SF_DATALESS)


def file_skip_reason(name: str, st: os.stat_result, siblings: frozenset[str]) -> str | None:
    """Why this file must stay where it is, or None. siblings holds lower-case names."""
    low = name.lower()
    attrs = getattr(st, 'st_file_attributes', 0)
    if low.endswith(PARTIAL_SUFFIXES) or low.startswith('~$') or '.part-frag' in low:
        return 'unfinished'
    if any(low + suffix in siblings for suffix in PARTIAL_SUFFIXES):
        return 'unfinished'  # Firefox keeps an empty 'x.zip' beside 'x.zip.part'
    if name.startswith('.') or attrs & (_ATTR_HIDDEN | _ATTR_SYSTEM):
        return 'hidden'
    if is_cloud_only(st):
        return 'cloud-only'
    if not stat.S_ISREG(st.st_mode):
        return 'special'
    return None
