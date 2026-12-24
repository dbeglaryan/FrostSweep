"""What FrostSweep must leave alone: protected folders, whole units and unsafe files.

One place for the rules, so scan, preview, organize and duplicates cannot disagree.
"""

from __future__ import annotations

import os
import stat
import sys
import tempfile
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
)

# Unfinished downloads and lock files. '.frostflow.part' is covered by '.part'.
PARTIAL_SUFFIXES = (
    '.crdownload', '.part', '.partial', '.download', '.opdownload', '.ytdl', '.aria2',
    '.!ut', '.!qb', '.tmp',
)

# Not all of these names exist in the stat module on every Python we support.
_ATTR_HIDDEN = 0x2
_ATTR_SYSTEM = 0x4
_ATTR_CLOUD = 0x1000 | 0x40000 | 0x400000  # OFFLINE, RECALL_ON_OPEN, RECALL_ON_DATA_ACCESS
_TAG_MOUNT_POINT = 0xA0000003              # NTFS junction or mounted volume
_SF_DATALESS = 0x40000000                  # macOS: content is only in the cloud

_WINDOWS_ROOT_DIRS = frozenset({
    'windows', 'windows.old', 'program files', 'program files (x86)', 'programdata',
    '$recycle.bin', 'system volume information',
})


# --- Protected folders ---

def _key(path: str) -> str:
    """Comparable form of a path. Windows and macOS ignore case by default."""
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
    path = os.path.normcase(os.path.normpath(path))
    return path.lower() if sys.platform == 'darwin' else path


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


def protection_check() -> Callable[[str], bool]:
    """Build one check from the current environment. Reuse it for a whole walk."""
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
        key = _real_key(path)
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


def is_protected(path: str) -> bool:
    """True when path is a system, program or app data folder, or lies inside one."""
    return protection_check()(path)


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

def is_link(entry: os.DirEntry[str], st: os.stat_result) -> bool:
    """Symlink or NTFS junction. Cloud folders use other reparse tags and are not links."""
    return entry.is_symlink() or getattr(st, 'st_reparse_tag', 0) == _TAG_MOUNT_POINT


def is_junction(path: str) -> bool:
    return getattr(os.lstat(path), 'st_reparse_tag', 0) == _TAG_MOUNT_POINT


def is_hidden_dir(name: str, st: os.stat_result) -> bool:
    # The system attribute alone is normal on folders with a custom icon or name.
    return name.startswith('.') or bool(getattr(st, 'st_file_attributes', 0) & _ATTR_HIDDEN)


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
    if attrs & _ATTR_CLOUD or getattr(st, 'st_flags', 0) & _SF_DATALESS:
        return 'cloud-only'
    if not stat.S_ISREG(st.st_mode):
        return 'special'
    return None
