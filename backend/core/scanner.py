"""File scanning, extension detection, and statistics."""

from __future__ import annotations

import os
from collections import Counter
from collections.abc import Collection
from dataclasses import dataclass, field
from typing import Any

from . import safety
from .config import ConfigDict

MAX_LEFT_ALONE_ITEMS = 200

# Order of the capped list. The walk meets hidden and linked folders first, often dozens of
# them in a home folder, and they must not push the kept projects off the list.
_REASON_ORDER = {'project': 0, 'app': 1, 'unreadable': 2, 'system': 3, 'link': 4, 'hidden': 5}


@dataclass
class FolderScan:
    """Files that may be moved, and what was left alone and why."""
    files: list[str] = field(default_factory=list)
    left_alone: list[dict[str, str]] = field(default_factory=list)

    def skip(self, path: str, reason: str, kind: str = 'file', detail: str = '') -> None:
        self.left_alone.append({'path': path, 'reason': reason, 'kind': kind, 'detail': detail})

    def summary(self) -> dict[str, Any]:
        """Counts per reason, plus a capped list: folders first, kept projects and apps on top."""
        items = sorted(self.left_alone, key=lambda i: (
            i['kind'] != 'folder', _REASON_ORDER.get(i['reason'], len(_REASON_ORDER))))
        return {
            'counts': dict(Counter(i['reason'] for i in self.left_alone)),
            'items': items[:MAX_LEFT_ALONE_ITEMS],
            'total': len(items),
        }


def _reason(e: Exception) -> str:
    """Why a path could not be read. The item names the path already, so the message need not."""
    strerror = e.strerror if isinstance(e, OSError) else None
    return strerror or str(e)


def scan_folder(folder: str, recursive: bool = False) -> FolderScan:
    """List the files FrostSweep may move. The folder name is always taken literally."""
    result = FolderScan()
    is_protected = safety.protection_check()
    if safety.is_unit_name(os.path.basename(os.path.normpath(folder))):
        result.skip(folder, 'app', 'folder', 'package or bundle')
        return result
    stack = [folder]
    while stack:
        current = stack.pop()
        try:
            with os.scandir(current) as it:
                entries = list(it)
        except OSError as e:
            result.skip(current, 'unreadable', 'folder', _reason(e))
            continue

        names = [e.name for e in entries]
        marker = safety.project_marker(names)
        if marker:
            result.skip(current, 'project', 'folder', marker)
            continue
        if current != folder and safety.is_portable_app(names):
            result.skip(current, 'app', 'folder', 'program with its own parts')
            continue

        siblings = frozenset(n.lower() for n in names)
        subfolders: list[str] = []
        for entry in entries:
            try:
                # On Windows this uses data the listing already returned, which is also
                # the only place RECALL_ON_OPEN is reported.
                st = entry.stat(follow_symlinks=False)
                is_dir = entry.is_dir()
            except OSError as e:
                result.skip(entry.path, 'unreadable', 'file', _reason(e))
                continue
            if is_dir:
                if not recursive:
                    continue
                if safety.is_link(entry, st):
                    result.skip(entry.path, 'link', 'folder')
                elif safety.is_hidden_dir(entry.name, st):
                    result.skip(entry.path, 'hidden', 'folder')
                elif safety.is_unit_name(entry.name):
                    result.skip(entry.path, 'app', 'folder', 'package or bundle')
                else:
                    try:
                        protected = is_protected(entry.path)
                    except (OSError, ValueError) as e:
                        # The check resolves links, so it asks the disk. A folder that does
                        # not answer cannot be shown to be safe.
                        result.skip(entry.path, 'unreadable', 'folder', _reason(e))
                        continue
                    if protected:
                        result.skip(entry.path, 'system', 'folder')
                    else:
                        subfolders.append(entry.path)
            elif safety.is_link(entry, st):
                result.skip(entry.path, 'link')
            else:
                reason = safety.file_skip_reason(entry.name, st, siblings)
                if reason:
                    result.skip(entry.path, reason)
                else:
                    result.files.append(entry.path)
        stack.extend(reversed(subfolders))
    return result


def iter_files(folder: str, recursive: bool = False) -> list[str]:
    return scan_folder(folder, recursive).files


def file_ext(path: str, known: Collection[str] = ()) -> str:
    """Lower-case extension, or '' when the text after the last dot is not one.

    'Invoice No. 45' and 'app.log.1' have no extension unless the user lists it.
    """
    ext = os.path.splitext(path)[1].lower()
    if ext in known:
        return ext
    body = ext[1:]
    return '' if not body or body.isdigit() or ' ' in body else ext


def known_extensions(config: ConfigDict) -> set[str]:
    return {e.lower() for v in config.values() if isinstance(v, list)
            for e in v if isinstance(e, str)}


def split_unknown(files: list[str], config: ConfigDict) -> tuple[list[str], list[str]]:
    """Split into files whose type is in a category, and all others."""
    known = known_extensions(config)
    matched: list[str] = []
    unknown: list[str] = []
    for f in files:
        (matched if file_ext(f, known) in known else unknown).append(f)
    return matched, unknown


def scan_extensions(files: list[str], known: Collection[str] = ()) -> list[str]:
    extensions: set[str] = set()
    for fp in files:
        if os.path.isfile(fp):
            ext = file_ext(fp, known)
            if ext:
                extensions.add(ext)
    return sorted(extensions)


def compute_scan_stats(
    files: list[str], config: ConfigDict, categories: list[str],
) -> dict[str, Any]:
    from .organizer import match_category_and_destination

    file_list = [f for f in files if os.path.isfile(f)]
    total_count = len(file_list)
    known = known_extensions(config)
    total_size = 0
    breakdown: dict[str, dict[str, Any]] = {}
    sizes: list[dict[str, Any]] = []

    for f in file_list:
        try:
            size = os.path.getsize(f)
        except OSError:
            size = 0
        total_size += size
        ext = file_ext(f, known)
        _, cat = match_category_and_destination(ext, config, categories)
        if cat not in breakdown:
            breakdown[cat] = {'count': 0, 'size': 0}
        breakdown[cat]['count'] += 1
        breakdown[cat]['size'] += size
        sizes.append({'name': os.path.basename(f), 'size': size, 'path': f})

    sizes.sort(key=lambda x: x['size'], reverse=True)
    top_5 = [{'name': s['name'], 'size_mb': round(s['size'] / (1024 ** 2), 2)} for s in sizes[:5]]

    for cat in breakdown:
        breakdown[cat]['size_mb'] = round(breakdown[cat]['size'] / (1024 ** 2), 1)

    return {
        'total_files': total_count,
        'total_size_bytes': total_size,
        'total_size_mb': round(total_size / (1024 ** 2), 1),
        'breakdown': breakdown,
        'top_5_largest': top_5,
    }
