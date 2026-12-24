"""Duplicate file detection by name and content hash."""

from __future__ import annotations

import hashlib
import logging
import os
import stat
from typing import Any

from .safety import file_stat, fold

logger = logging.getLogger(__name__)

# A link that took a scanned file's place is not opened, and a pipe does not make the open
# wait. Windows has neither flag, so there file_hash looks at the file just before opening it.
_OPEN_FLAGS = (os.O_RDONLY | getattr(os, 'O_BINARY', 0) | getattr(os, 'O_NOFOLLOW', 0)
               | getattr(os, 'O_NONBLOCK', 0))


def file_hash(filepath: str, block_size: int = 65536) -> str | None:
    try:
        h = hashlib.md5()
        if os.name == 'nt' and file_stat(filepath) is None:
            return None
        with open(os.open(filepath, _OPEN_FLAGS), 'rb') as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
                return None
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
    only_files = [f for f in files if file_stat(f) is not None]

    # Names the file system takes for one name are one group, shown as first spelled.
    by_name: dict[str, list[str]] = {}
    spelled: dict[str, str] = {}
    for f in only_files:
        name = os.path.basename(f)
        by_name.setdefault(spelled.setdefault(fold(name), name), []).append(f)
    name_dupes = {k: v for k, v in by_name.items() if len(v) > 1}

    by_hash: dict[str, list[str]] = {}
    for f in only_files:
        h = file_hash(f)
        if h:
            by_hash.setdefault(h, []).append(f)
    content_dupes = {k: v for k, v in by_hash.items() if len(v) > 1}

    return {
        'name_duplicates': name_dupes,
        'content_duplicates': content_dupes,
        'summary': {
            'name_dupe_files': sum(len(v) for v in name_dupes.values()),
            'name_dupe_groups': len(name_dupes),
            'content_dupe_files': sum(len(v) for v in content_dupes.values()),
            'content_dupe_groups': len(content_dupes),
        }
    }
