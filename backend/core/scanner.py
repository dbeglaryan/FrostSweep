"""File scanning, extension detection, and statistics."""

from __future__ import annotations

import os
import stat
import unicodedata
from collections import Counter
from collections.abc import Callable, Collection
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from . import families, safety
from .config import ConfigDict
from .jobs import UNWATCHED, Watch

if TYPE_CHECKING:
    # rules imports file_ext from here, so at run time it is imported inside the functions.
    from .rules import Match, RuleTable

MAX_LEFT_ALONE_ITEMS = 200

# Order of the capped list. The walk meets hidden and linked folders first, often dozens of
# them in a home folder, and they must not push the kept projects off the list.
# A saved web page's folder is kept whole too, as a project is.
_REASON_ORDER = {'project': 0, 'app': 1, 'saved web page folder': 2, 'unreadable': 3,
                 'system': 4, 'link': 5, 'hidden': 6}

# The stable code of each reason, which scripts and the UI group by. The reasons stay as they
# are, because they are the keys of the summary's counts, which scripts already read. 'system'
# is a protected folder; a file marked as a system file is counted as hidden, with its own code.
REASON_CODES = {
    'project': 'project', 'app': 'app', 'link': 'shortcut', 'system': 'protected',
    'hidden': 'hidden', 'unfinished': 'unfinished', 'cloud-only': 'cloud_only',
    'unreadable': 'unreadable', 'special': 'special', 'reserved name': 'reserved_name',
    'unknown type': 'no_rule',
    # Files that belong together (families): one kept with a file that is not moving, a
    # saved web page, and the folder of one or a file inside it.
    'family': 'family', 'saved web page': 'saved_page',
    'saved web page folder': 'saved_page_folder',
}


# Files that are only a link to something else: a Windows shortcut, and the saved address of a
# web page on Windows and macOS. The words are the detail of their row in a plan.
LINK_FILES = {'.lnk': 'Windows shortcut', '.url': 'internet shortcut',
              '.webloc': 'internet shortcut'}


def link_file(path: str) -> str | None:
    """What kind of link file the name says this is, or None. The file is never opened."""
    return LINK_FILES.get(os.path.splitext(path)[1].lower())


def reason_code(reason: str) -> str:
    """The code of a reason. One with no code of its own gets 'left_alone', so that no item and
    no row of a plan is ever without a code."""
    return REASON_CODES.get(reason, 'left_alone')


@dataclass
class FolderScan:
    """Files that may be moved, and what was left alone and why."""
    files: list[str] = field(default_factory=list)
    left_alone: list[dict[str, str]] = field(default_factory=list)
    # What the chosen folder was when it was listed (safety.entry_id), so that a later step can
    # tell whether something else has taken its place since. None if it was not listed.
    folder_id: safety.EntryId | None = None
    # With keep_listings: (name, is a folder) of every entry of each folder whose files count,
    # by families.path_key, so finding families reads no folder a second time.
    listings: dict[str, list[tuple[str, bool]]] = field(default_factory=dict)
    # With keep_listings: the size in bytes of every entry listed that is no folder, moved or
    # not, from the look the scan takes anyway. A link has its own size, never its target's.
    sizes: dict[str, int] = field(default_factory=dict)

    def skip(self, path: str, reason: str, kind: str = 'file', detail: str = '',
             code: str = '') -> None:
        """Leave path alone. code is the reason's own code unless one is given."""
        self.left_alone.append({'path': path, 'reason': reason, 'kind': kind, 'detail': detail,
                                'code': code or reason_code(reason)})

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


def scan_folder(folder: str, recursive: bool = False, keep_listings: bool = False,
                job: Watch = UNWATCHED) -> FolderScan:
    """List the files FrostSweep may move. The folder name is always taken literally.

    Never follows a link. Even looking at a link's target can make Windows contact the computer
    it names, and send the user's sign-in there, or hang on a dead network mount.

    A saved web page and its '<name>_files' folder are left alone together: the page is not
    returned, and the folder is not entered. keep_listings keeps the names of each folder
    listed, for finding the files that belong together (FolderScan.listings), and the sizes of
    the files in it (FolderScan.sizes). job hears how many files were looked at so far, and can
    stop the walk between two entries, by jobs.Stopped.
    """
    result = FolderScan()
    # The walk enters no link and checks that no folder on its way was swapped for one (below),
    # so under a resolved folder its paths need no resolving. Resolving one would follow a link
    # that took a folder's place after the folder was listed.
    is_protected = safety.protection_check(resolve=os.path.realpath(folder) != folder)
    if safety.is_unit_name(os.path.basename(os.path.normpath(folder))):
        result.skip(folder, 'app', 'folder', 'package or bundle')
        return result
    # Each folder still to list, with its lstat from when its parent was listed. If it, or a
    # folder above it, is swapped for a link after that, its path leads to another folder, and
    # that folder has another identity.
    stack: list[tuple[str, os.stat_result | None]] = [(folder, None)]
    looked_at = 0  # entries that are no folder
    while stack:
        current, found_as = stack.pop()
        job.check()
        try:
            before = os.lstat(current)
            if found_as is not None and _swapped(before, found_as):
                # This folder, or one above it, was swapped since its parent was listed.
                result.skip(current, 'link', 'folder')
                continue
            with os.scandir(current) as it:
                # By name, so that a plan is the same whatever order the system lists them in
                entries = sorted(it, key=lambda entry: entry.name)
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
        pages, page_folders = _saved_pages(entries)
        # What this listing finds counts only if the folder is still itself after the listing.
        here = FolderScan()
        subfolders: list[tuple[str, os.stat_result]] = []
        listing: list[tuple[str, bool]] = []
        for entry in entries:
            job.check()
            try:
                # On Windows this uses data the listing already returned, which is also
                # the only place RECALL_ON_OPEN is reported. It describes a link itself.
                st = entry.stat(follow_symlinks=False)
            except OSError as e:
                looked_at += 1
                here.skip(entry.path, 'unreadable', 'file', _reason(e))
                if keep_listings:
                    listing.append((entry.name, False))
                continue
            if keep_listings:
                counts_as_folder = families.counts_as_folder(st)
                listing.append((entry.name, counts_as_folder))
                if not counts_as_folder:
                    here.sizes[entry.path] = st.st_size
            if safety.is_link(st):
                # Folder or file is read from the link itself, never from its target.
                # Folder links count only in a walk of subfolders, like other folders.
                if safety.is_folder_link(st):
                    if recursive:
                        here.skip(entry.path, 'link', 'folder')
                else:
                    here.skip(entry.path, 'link')
                continue
            is_dir = stat.S_ISDIR(st.st_mode)
            if not is_dir:
                looked_at += 1
                job.at(looked_at, None, entry.path)
            if safety.is_reserved_name(entry.name):
                if recursive or not is_dir:
                    here.skip(entry.path, 'reserved name', 'folder' if is_dir else 'file')
                continue
            if is_dir:
                if not recursive:
                    continue
                if safety.is_hidden_dir(entry.name, st):
                    here.skip(entry.path, 'hidden', 'folder')
                elif safety.is_unit_name(entry.name):
                    here.skip(entry.path, 'app', 'folder', 'package or bundle')
                else:
                    try:
                        protected = is_protected(entry.path)
                    except (OSError, ValueError) as e:
                        # A check that resolves links asks the disk. A folder that does not
                        # answer cannot be shown to be safe.
                        here.skip(entry.path, 'unreadable', 'folder', _reason(e))
                        continue
                    if protected:
                        here.skip(entry.path, 'system', 'folder')
                        continue
                    if entry.name in page_folders:
                        # Kept whole beside its page, which needs it to show. Not entered, so
                        # nothing inside is listed or counted.
                        here.skip(entry.path, 'saved web page folder', 'folder',
                                  page_folders[entry.name])
                        continue
                    try:
                        # Its identity, for the check before it is listed. A Windows listing
                        # carries no file id.
                        sub = os.lstat(entry.path)
                    except OSError as e:
                        here.skip(entry.path, 'unreadable', 'folder', _reason(e))
                        continue
                    if safety.is_link(sub) or not stat.S_ISDIR(sub.st_mode):
                        here.skip(entry.path, 'link', 'folder')  # swapped since the listing
                    else:
                        subfolders.append((entry.path, sub))
            else:
                reason = safety.file_skip_reason(entry.name, st, siblings)
                if reason:
                    # A system file still counts as hidden, as it always has, with its own code.
                    system = reason == 'hidden' and safety.is_system_file(st)
                    here.skip(entry.path, reason, code='system' if system else '')
                elif entry.name in pages:
                    # After the reasons above, so a hidden, unfinished or cloud-only page keeps
                    # its own. The page stays with its folder, which it needs to show.
                    here.skip(entry.path, 'saved web page', 'file', pages[entry.name])
                else:
                    here.files.append(entry.path)
        try:
            # If this folder, or one above it, was swapped while it was listed, the listing and
            # the lstats of its subfolders may be of another folder. Then none of it counts.
            swapped = _swapped(os.lstat(current), before)
        except OSError as e:
            result.skip(current, 'unreadable', 'folder', _reason(e))
            continue
        if swapped:
            result.skip(current, 'link', 'folder')
            continue
        if found_as is None:
            result.folder_id = safety.entry_id(before)  # the chosen folder, as it was listed
        result.files += here.files
        result.left_alone += here.left_alone
        if keep_listings:
            result.listings[families.path_key(current)] = listing
            result.sizes.update(here.sizes)
        stack.extend(reversed(subfolders))
    return result


def _swapped(now: os.stat_result, then: os.stat_result) -> bool:
    """now is another entry than then: another folder, or a link that took its place."""
    return safety.entry_id(now) != safety.entry_id(then)


def _saved_pages(entries: list[os.DirEntry[str]]) -> tuple[dict[str, str], dict[str, str]]:
    """The saved web pages of one listing: {page name: its folder's name} and {folder name:
    its page's name}. By names, and an lstat of an entry only if it is named like a page's
    folder ('page_files'), to see that it is a folder: in nearly every folder none is."""
    named = [e for e in entries if families.named_like_page_folder(e.name)]
    folders = [e.name for e in named if _is_folder(e)]
    if not folders:
        return {}, {}
    # Only a file can be a page, as the plan's families see it: not a folder named 'x.html'.
    files = [e.name for e in entries if families.is_web_page(e.name) and not _is_folder(e)]
    pages: dict[str, str] = {}
    kept: dict[str, str] = {}
    for page, folder in families.saved_pages(files, folders):
        pages.setdefault(page, folder)  # 'page_files' before 'page.files', as they sort
        kept.setdefault(folder, page)
    return pages, kept


def _is_folder(entry: os.DirEntry[str]) -> bool:
    """By the entry's own lstat, never through a link (families.counts_as_folder)."""
    try:
        return families.counts_as_folder(entry.stat(follow_symlinks=False))
    except OSError:
        return False


def iter_files(folder: str, recursive: bool = False) -> list[str]:
    return scan_folder(folder, recursive).files


def file_ext(path: str, known: Collection[str] = ()) -> str:
    """Lower-case, composed extension, or '' when the text after the last dot is not one.

    'Invoice No. 45' and 'app.log.1' have no extension unless the user lists it. Composed
    (NFC) as the rule table compares types, so known can be its suffixes: macOS may store
    'é' as 'e' and a separate accent.
    """
    ext = os.path.splitext(path)[1].lower()
    if not ext.isascii():
        ext = unicodedata.normalize('NFC', ext)
    if ext in known:
        return ext
    body = ext[1:]
    return '' if not body or body.isdigit() or ' ' in body else ext


def split_unknown(
    files: list[str], config: ConfigDict, table: RuleTable | None = None,
    match: Callable[[str], Match] | None = None,
) -> tuple[list[str], list[str]]:
    """Split into files whose type a category lists, and all others. A numbered copy of a
    listed type (app.log.1) and a packed tar count as listed, as the plan files them so.

    table is the request's rule table; without it one is built from config. match is the
    request's organizer.ContentTypes.match, when the plan may read files: then a file whose
    first bytes show a listed type counts as listed too. Without it, only names decide.
    """
    from .rules import compile_rules  # rules imports this module
    find = match or (table or compile_rules(config)).match
    matched: list[str] = []
    unknown: list[str] = []
    for f in files:
        (matched if find(f).listed else unknown).append(f)
    return matched, unknown


def scan_extensions(files: list[str], known: Collection[str] = ()) -> list[str]:
    extensions: set[str] = set()
    for fp in files:
        if safety.file_stat(fp) is not None:
            ext = file_ext(fp, known)
            if ext:
                extensions.add(ext)
    return sorted(extensions)


def compute_scan_stats(
    files: list[str], config: ConfigDict, categories: list[str], table: RuleTable | None = None,
    match: Callable[[str], Match] | None = None,
) -> dict[str, Any]:
    """Counts and sizes, by the category the run would use for each file.

    table is the request's rule table; without it one is built from config. categories is
    no longer needed, because the table keeps the settings' order itself. match is the
    request's organizer.ContentTypes.match where the plan would read files too, so a file is
    counted where the plan puts it; without it, only names decide.
    """
    from .rules import compile_rules  # rules imports this module
    find = match or (table or compile_rules(config)).match

    file_list = [(f, st) for f in files if (st := safety.file_stat(f)) is not None]
    total_count = len(file_list)
    total_size = 0
    breakdown: dict[str, dict[str, Any]] = {}
    sizes: list[dict[str, Any]] = []

    for f, st in file_list:
        size = st.st_size
        total_size += size
        cat = find(f).category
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
