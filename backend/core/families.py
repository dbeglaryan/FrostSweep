"""Keep files that belong together in one place.

A family is a file plus the files that only make sense beside it: a video and its subtitles,
a photo with its sidecars, its RAW twin and its Live Photo video, a disc image and its cue
sheet. Members share a folder and a stem, compared without case or Unicode form.

Each family has one leader. Its followers take the leader's destination and never move
without it. A family moves whole or stays whole: when one member cannot move (the scan left it
alone, or the user excluded it), every member stays and says why. Only the user can split a
family, and then each member is planned on its own.

A saved web page and its '<name>_files' folder both stay where they are. Moving the folder
whole needs folder support in the journal and in Undo, so this version does not.

Names only: nothing here opens a file. A listing never follows a link, and the one size asked
for is that of a .mov beside a still, by lstat, to tell a Live Photo from a film.
"""

from __future__ import annotations

import os
import re
import stat
import unicodedata
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field

from . import safety

# In rank order: with several possible leaders, the first type in the tuple leads.
VIDEOS = ('.mkv', '.mp4', '.avi', '.mov', '.webm', '.m4v', '.wmv')
SUBTITLES = ('.srt', '.ass', '.ssa', '.vtt', '.sub', '.idx')
# A rendered photo leads its RAW twin, because its category is the one people expect.
RENDERED = ('.jpg', '.jpeg', '.heic', '.heif', '.png')
IMAGES = (
    *RENDERED,
    '.dng', '.cr2', '.cr3', '.crw', '.nef', '.nrw', '.arw', '.srf', '.sr2', '.orf', '.rw2',
    '.raf', '.pef', '.ptx', '.srw', '.x3f', '.3fr', '.fff', '.iiq', '.mrw', '.kdc', '.dcr',
    '.mos', '.erf', '.mef', '.raw', '.rwl', '.gpr',
)
SIDECARS = ('.aae', '.xmp')
LIVE_PHOTO_VIDEO = '.mov'
LIVE_PHOTO_STILLS = ('.heic', '.heif', '.jpg', '.jpeg', '.dng')  # .dng: Apple ProRAW
# The moving part of a Live Photo lasts about 3 seconds and takes a few MB. A bigger .mov is a
# film that shares its name with a still, such as a poster saved beside it.
LIVE_PHOTO_MAX_BYTES = 20 * 1024 * 1024
# A cue sheet names its disc image inside it, so a family that holds one is never renamed.
CUE_SHEET = '.cue'
CUE_IMAGES = ('.bin', '.img', '.iso', '.flac', '.ape', '.wv', '.wav')
# Never a member: the download it describes may still be seeding from where it is.
NEVER_LEADS = ('.torrent',)
WEB_PAGES = ('.html', '.htm', '.xhtml', '.mhtml', '.mht')
_WEB_PAGE_TAILS = frozenset(t[1:] for t in WEB_PAGES)
PAGE_FOLDER_SUFFIXES = ('_files', '.files')
# Every type that can be in a family. A name of any other type is never looked at twice.
_MEMBER_TYPES = frozenset((*VIDEOS, *SUBTITLES, *IMAGES, *SIDECARS, *CUE_IMAGES, CUE_SHEET))
_MEMBER_TAILS = frozenset(t[1:] for t in _MEMBER_TYPES)

MAX_TAGS = 3  # 'movie.en.sdh.forced.srt'
MAX_NAME_TRIES = 100

SAVED_PAGE = 'saved web page kept together'
WITH = 'with {}'
KEPT_WITH = 'kept with {}'

# What a family is, for the plan's notes, in the order the first that fits is chosen.
LIVE_PHOTO = 'live_photo'                        # a still and the video of a Live Photo
FILM_WITH_SUBTITLES = 'film_with_subtitles'
PHOTO_WITH_RAW = 'photo_with_raw'                # a photo and its RAW copy
PHOTO_IN_TWO_FORMATS = 'photo_in_two_formats'    # one photo saved as HEIC and as JPG
DISC_WITH_CUE_SHEET = 'disc_with_cue_sheet'
SUBTITLE_PAIR = 'subtitle_pair'                  # the .idx and .sub of one subtitle
PHOTO_WITH_EDITS = 'photo_with_edits'            # a photo and its .aae or .xmp
VIDEO_WITH_EDITS = 'video_with_edits'            # a video and its .xmp
KINDS = (LIVE_PHOTO, FILM_WITH_SUBTITLES, PHOTO_WITH_RAW, PHOTO_IN_TWO_FORMATS,
         DISC_WITH_CUE_SHEET, SUBTITLE_PAIR, PHOTO_WITH_EDITS, VIDEO_WITH_EDITS)

# Why names() found no names for a family.
TWINS = 'twins'    # two members differ only in case or Unicode form
CUE = 'cue'        # a cue sheet's family keeps its own names, and one is taken
TAKEN = 'taken'    # every try clashes

# 'pt-BR', 'zh-Hans', 'es-419'. Plain words ('en', 'eng', 'forced') are checked separately.
_LANGUAGE_TAG = re.compile(r'[a-z]{2,3}(?:[-_][a-z0-9]{2,8})+', re.ASCII | re.IGNORECASE)

# (name, is a folder) for every entry of a folder. Injectable, so tests never read real folders.
ListDir = Callable[[str], Iterable[tuple[str, bool]]]
# The size of a file in bytes, or None when it is not known.
SizeOf = Callable[[str], int | None]


@dataclass(frozen=True)
class Member:
    """Where one file of the plan stands.

    leader: the file this one moves with, or None for a leader or a file on its own.
    reason: plain words for the plan row, '' when there is nothing to say.
    stays: leave the file where it is, whatever its category says.
    """
    leader: str | None = None
    reason: str = ''
    stays: bool = False


ALONE = Member()


class Families:
    """What find_families() found. Paths are the strings it was given."""

    def __init__(self) -> None:
        self.members: dict[str, Member] = {}
        # Folder -> reason. Leave each one alone whole, and do not sort what is inside it.
        self.folders: dict[str, str] = {}
        self._followers: dict[str, list[str]] = {}
        self._parts: dict[str, tuple[str, str]] = {}
        self._pages: dict[str, str] = {}
        self._kept: dict[str, str] = {}  # a member that stays -> the name it is kept with
        self._order: list[str] = []

    def member(self, path: str) -> Member:
        return self.members.get(path, ALONE)

    def followers(self, leader: str) -> list[str]:
        """The files that move with leader. Some may come from may_follow."""
        return list(self._followers.get(leader, ()))

    def groups(self) -> dict[str, list[str]]:
        """Every leader that moves with followers, and those followers."""
        return {leader: list(f) for leader, f in self._followers.items()}

    def order(self) -> list[str]:
        """Every file to plan, each leader directly followed by its followers.

        Planning in this order means a follower always finds its leader's destination.
        """
        result: list[str] = []
        for path in self._order:
            member = self.members[path]
            if member.leader is not None and not member.stays:
                continue  # placed right after its leader
            result.append(path)
            result.extend(self._followers.get(path, ()))
        return result

    def page_of(self, folder: str) -> str | None:
        """The saved page that a folder in self.folders belongs to."""
        return self._pages.get(folder)

    def kept_with(self, path: str) -> str:
        """For a member that stays because its family does, the name of the file that keeps
        it: the leader's, or for the leader the member that is not moving. '' otherwise."""
        return self._kept.get(path, '')

    def kind(self, leader: str) -> str:
        """What the family of this leader is, as family_kind() names it."""
        return family_kind(leader, self._followers.get(leader, ()))

    def names(
        self, paths: Iterable[str], taken: Callable[[str], bool], tries: int = MAX_NAME_TRIES,
    ) -> dict[str, str] | None:
        """New file names that keep a family recognisable, or None if every try clashes.

        One suffix for all: 'movie_1.mkv' with 'movie_1.en.srt', never 'movie_1.mkv' with
        'movie.srt', which would pair the subtitles with another movie of that name. The first
        try keeps the names as they are. taken(name) says whether the destination has it.
        A family with a cue sheet gets only its own names: the sheet names its disc image
        inside it, so after a rename it would point at another file of that name, or at none.
        why_unnamed() says which of these it was.
        """
        parts = self._name_parts(paths)
        if len({_one_name(prefix + rest) for prefix, rest in parts.values()}) < len(parts):
            # Two members differ only in case or Unicode form, which Linux allows. On Windows
            # or macOS they may be one file, and no suffix changes that: the same one goes
            # into both.
            return None
        if any(_ext(p) == CUE_SHEET for p in parts):
            tries = min(tries, 1)
        for n in range(tries):
            suffix = f"_{n}" if n else ""
            new = {p: f"{prefix}{suffix}{rest}" for p, (prefix, rest) in parts.items()}
            if not any(taken(name) for name in new.values()):
                return new
        return None

    def why_unnamed(self, paths: Iterable[str]) -> str:
        """Why names() gave these paths no names: TWINS, CUE or TAKEN."""
        parts = self._name_parts(paths)
        if len({_one_name(prefix + rest) for prefix, rest in parts.values()}) < len(parts):
            return TWINS
        return CUE if any(_ext(p) == CUE_SHEET for p in parts) else TAKEN

    def _name_parts(self, paths: Iterable[str]) -> dict[str, tuple[str, str]]:
        return {p: self._parts.get(p) or _split_name(os.path.basename(p)) for p in paths}


def family_kind(leader: str, followers: Iterable[str]) -> str:
    """What a family is, from the types of its leader and its followers: one of KINDS."""
    lead = _ext(leader)
    types = {_ext(f) for f in followers}
    if lead in IMAGES:
        if LIVE_PHOTO_VIDEO in types:
            return LIVE_PHOTO
        if any(t in IMAGES and t not in RENDERED for t in types):
            return PHOTO_WITH_RAW
        if any(t in RENDERED for t in types):
            return PHOTO_IN_TWO_FORMATS
        return PHOTO_WITH_EDITS
    if lead in VIDEOS:
        return FILM_WITH_SUBTITLES if any(t in SUBTITLES for t in types) else VIDEO_WITH_EDITS
    if lead in CUE_IMAGES:
        return DISC_WITH_CUE_SHEET
    return SUBTITLE_PAIR  # an .idx leads only its .sub


def counts_as_folder(st: os.stat_result) -> bool:
    """Whether an entry, by its own lstat, is a folder for the listing. A link counts as one
    only where Windows records that it was made for a folder, as the scan counts it. Either
    way nothing is looked at through it."""
    return safety.is_folder_link(st) if safety.is_link(st) else stat.S_ISDIR(st.st_mode)


def list_dir(folder: str) -> list[tuple[str, bool]]:
    """(name, is a folder) for every entry, or [] if the folder cannot be read.

    Never follows a link: each entry is judged by its own lstat (counts_as_folder). An entry
    that cannot be looked at counts as a file name, which only ever keeps a family whole.
    """
    if safety.reserved_part(folder):
        return []  # Windows would list the folder it reads this name as
    try:
        with os.scandir(folder) as it:
            entries = list(it)
    except (OSError, ValueError):
        return []
    found: list[tuple[str, bool]] = []
    for entry in entries:
        try:
            # On Windows this uses data the listing already returned. It describes a link
            # itself, never what it leads to.
            is_folder = counts_as_folder(entry.stat(follow_symlinks=False))
        except OSError:
            is_folder = False
        found.append((entry.name, is_folder))
    return found


def find_families(
    paths: Iterable[str],
    may_follow: Iterable[str] = (),
    root: str | None = None,
    list_dir: ListDir = list_dir,
    split: Iterable[str] = (),
    size_of: SizeOf | None = None,
) -> Families:
    """Find the families among the files of one plan.

    paths: full paths of the files the plan may move.
    may_follow: files the plan left out (a filter, an unknown type) that may still move with
        their leader. A file in neither list is not moving, so its family stays whole. One in
        a saved page's folder is a member too, which stays with the page, as the plan's own
        files there do: then it says why it stays.
    root: the folder the user chose, or else the folder that holds the whole plan. Saved-page
        folders are looked for up to it. When it is itself named like '<name>_files', its
        parent is read too, to find its page.
    list_dir: reads one folder. Each folder that holds a file of the plan is read once, to
        find the members the plan does not list, unless it is inside a saved page's folder,
        where everything stays anyway. The parent of a folder named like '<name>_files' is
        read once too, to find its page. The plan passes one that answers from the scan's
        own listings, so no folder is read twice.
    split: files whose family the user chose to split, any member will do. Each member of
        such a family is planned on its own. A saved web page cannot be split.
    size_of: the size in bytes of a file in paths or may_follow, or None when it is not known.
        It is asked only about a .mov that shares its stem with a still, to tell a Live Photo
        from a film, and an OSError counts as not known. A .mov with subtitles is a film
        either way, and one of unknown size is a Live Photo.
    """
    result = Families()
    result._order = plan = list(dict.fromkeys(paths))
    planned = set(plan)
    left_out = _by_folder(p for p in may_follow if p not in planned)
    if not plan and not left_out:
        return result
    folders = _by_folder(plan)
    optional = {key: dict(files) for key, (_, files) in left_out.items()}

    listings = _Listings(list_dir)
    top = root if root is not None else _common_folder([f for f, _ in folders.values()])
    pages = _Pages(listings, top)
    apart = {path_key(p) for p in split}
    for key, (folder, here) in folders.items():
        page = pages.above(folder)
        if page is not None:
            for _, path in here:
                result.members[path] = Member(page, SAVED_PAGE, True)
        else:
            _settle_folder(result, folder, dict(here), optional.get(key, {}), apart, listings,
                           pages, size_of)
    for key, (folder, here) in left_out.items():
        # Not moving either way, but a page's .css then says it stays with the page, as the
        # images beside it do, and not that no category takes it. Each folder is looked up
        # once: above() keeps what it found.
        page = pages.above(folder)
        if page is not None:
            for _, path in here:
                result.members[path] = Member(page, SAVED_PAGE, True)
    result.folders, result._pages = pages.report()
    for path in plan:
        result.members.setdefault(path, ALONE)
    return result


def is_web_page(name: str) -> bool:
    """A name a saved web page can have: 'page.html'."""
    # The text after the last dot first, as in _could_belong(): the scan asks this of every
    # file beside a folder named like a page's.
    return name.rpartition('.')[2].lower() in _WEB_PAGE_TAILS and _ext(name) in WEB_PAGES


def saved_pages(files: Iterable[str], folders: Iterable[str]) -> list[tuple[str, str]]:
    """(page, folder) for every saved web page in one folder: 'page.html' beside a
    'page_files' or 'page.files' folder. Names only, so the scan can call it per folder."""
    wanted: dict[str, list[str]] = {}  # the stem a page needs -> the folders that want it
    for folder in folders:
        key = _key(folder)
        for suffix in PAGE_FOLDER_SUFFIXES:
            if key.endswith(suffix) and len(key) > len(suffix):
                wanted.setdefault(key[:-len(suffix)], []).append(folder)
    if not wanted:
        return []  # nearly every folder: no name of a file is looked at
    pairs: set[tuple[str, str]] = set()
    for name in files:
        if is_web_page(name):
            stem = _stem(name)
            if stem:
                pairs.update((name, folder) for folder in wanted.get(_key(stem), ()))
    return sorted(pairs)


# --- One folder ---

@dataclass
class _Folder:
    """The families among the file names of one folder."""
    leader_of: dict[str, str] = field(default_factory=dict)  # follower -> its family's leader
    parts: dict[str, tuple[str, str]] = field(default_factory=dict)  # name == prefix + rest

    def families(self) -> dict[str, list[str]]:
        found: dict[str, list[str]] = {}
        for follower, leader in sorted(self.leader_of.items()):
            found.setdefault(leader, []).append(follower)
        return found


def _group(names: Iterable[str], live_video: Callable[[str], bool] = lambda _: True) -> _Folder:
    """Find the families among the file names of one folder. Moves and reads nothing.

    live_video(name) says whether a .mov that shares its stem with a still may be the moving
    part of a Live Photo.
    """
    files = sorted({n for n in names if _could_belong(n)})
    images, images_by_name = _index(files, IMAGES)
    videos, videos_by_name = _index(files, VIDEOS)
    discs, discs_by_name = _index(files, CUE_IMAGES)
    owner: dict[str, tuple[str, str]] = {}  # member -> (whom it goes with, its stem part)

    for name in files:
        ext = _ext(name)
        match: tuple[str, str] | None = None
        if ext in SUBTITLES:
            match = _owner(_subtitle_stems(_stem(name)), videos, videos_by_name)
        elif ext in SIDECARS:
            stems = [_stem(name)]
            match = _owner(stems, images, images_by_name) or _owner(stems, videos, videos_by_name)
        elif ext == CUE_SHEET:
            match = _owner([_stem(name)], discs, discs_by_name)
        if match is not None:
            owner[name] = match
    # A Live Photo's video never has subtitles, so a .mov with its own is a film.
    films = {lead for name, (lead, _) in owner.items() if _ext(name) in SUBTITLES}
    for stills in images.values():
        lead = stills[0]
        for other in stills[1:]:
            owner[other] = (lead, _stem(other))  # a RAW twin, or a second copy of the photo
        if any(_ext(s) in LIVE_PHOTO_STILLS for s in stills):
            for video in videos.get(_key(_stem(lead)), ()):
                if _ext(video) == LIVE_PHOTO_VIDEO and video not in films and live_video(video):
                    owner[video] = (lead, _stem(video))
    _pair_vobsub(files, owner)

    found = _Folder()
    for name, (lead, prefix) in owner.items():
        for _ in range(4):  # chains are at most two long: subtitles, Live Photo video, photo
            if lead not in owner:
                break
            lead = owner[lead][0]
        found.leader_of[name] = lead
        found.parts[name] = (prefix, name[len(prefix):])
        found.parts.setdefault(lead, _split_name(lead))
    return found


def _could_belong(name: str) -> bool:
    """A name of a type that can be in a family. Its stem is never empty then: splitext finds
    no type in '.srt'. A .torrent is never a member."""
    # The text after the last dot first: it rules out nearly every other name, at little cost.
    return name.rpartition('.')[2].lower() in _MEMBER_TAILS and _ext(name) in _MEMBER_TYPES


def _index(
    files: list[str], types: tuple[str, ...],
) -> tuple[dict[str, list[str]], dict[str, list[str]]]:
    """Files of these types by stem and by full name, the best leader first."""
    chosen = sorted((n for n in files if _ext(n) in types), key=lambda n: (types.index(_ext(n)), n))
    by_stem: dict[str, list[str]] = {}
    by_name: dict[str, list[str]] = {}
    for name in chosen:
        by_stem.setdefault(_key(_stem(name)), []).append(name)
        by_name.setdefault(_key(name), []).append(name)
    return by_stem, by_name


def _owner(
    stems: Iterable[str], by_stem: dict[str, list[str]], by_name: dict[str, list[str]],
) -> tuple[str, str] | None:
    """The file a follower goes with, and the part of its name that matched, or None.

    A stem matches a file's stem ('photo.xmp') or its whole name ('photo.cr2.xmp').
    """
    for stem in stems:
        key = _key(stem)
        if key in by_stem:
            return by_stem[key][0], stem
        if key in by_name:
            return by_name[key][0], _stem(stem)
    return None


def _subtitle_stems(stem: str) -> list[str]:
    """'movie.eng.forced', then 'movie.eng', then 'movie': the longest match wins."""
    stems = [stem]
    head = stem
    for _ in range(MAX_TAGS):
        head, dot, tag = head.rpartition('.')
        if not dot or not head or not _is_tag(tag):
            break
        stems.append(head)
    return stems


def _is_tag(part: str) -> bool:
    """A language, a flag such as 'forced' or 'sdh', or a track number."""
    return (part.isalpha() or (part.isdigit() and len(part) <= 2)
            or _LANGUAGE_TAG.fullmatch(part) is not None)


def _pair_vobsub(files: list[str], owner: dict[str, tuple[str, str]]) -> None:
    """Without a video, 'movie.sub' still goes with 'movie.idx': the pair is one subtitle."""
    idx: dict[str, str] = {}
    for name in files:
        if _ext(name) == '.idx' and name not in owner:
            idx.setdefault(_key(_stem(name)), name)
    for name in files:
        lead = idx.get(_key(_stem(name)))
        if _ext(name) == '.sub' and name not in owner and lead is not None:
            owner[name] = (lead, _stem(name))


def _settle_folder(
    result: Families, folder: str, planned: dict[str, str], optional: dict[str, str],
    apart: set[str], listings: _Listings, pages: _Pages, size_of: SizeOf | None,
) -> None:
    """Decide every family of one folder that has a file in the plan.

    planned and optional: name -> path of the files here in the plan, and of those that may
    follow. apart: path keys of the files whose family the user split.
    """
    for name in pages.look_in(folder):
        if name in planned:
            result.members[planned[name]] = Member(None, SAVED_PAGE, True)
    files, _ = listings.get(folder)
    # Only names of a type that can be in a family count, so a big folder costs one look at
    # each name. A listed name that is a given file spelled another way, as the system compares
    # names (safety.fold), is that file, not a member.
    planned_here = {n: p for n, p in planned.items() if _could_belong(n)}
    optional_here = {n: p for n, p in optional.items() if _could_belong(n)}
    given = {safety.fold(n) for n in (*planned_here, *optional_here)}

    def live_video(name: str) -> bool:
        # A .mov the plan does not hold is not moving, so it keeps its family where it is.
        path = planned.get(name) or optional.get(name)
        return path is None or size_of is None or _small(size_of, path)

    listed = (n for n in files if _could_belong(n) and safety.fold(n) not in given)
    found = _group({*listed, *planned_here, *optional_here}, live_video)
    for lead, followers in found.families().items():
        members = [lead, *followers]
        if not any(m in planned for m in members):
            continue
        if apart and any(path_key(os.path.join(folder, m)) in apart for m in members):
            continue  # split by the user: every member is planned on its own
        absent = [m for m in members if m not in planned and m not in optional]
        if absent or lead not in planned:
            leader = planned.get(lead) or optional.get(lead) or os.path.join(folder, lead)
            blocker = lead if lead not in planned else absent[0]
            _keep(result, leader, lead, members, planned, blocker)
            continue
        leader = planned[lead]
        moving = [planned.get(m) or optional[m] for m in followers]
        result._followers[leader] = moving
        result._parts[leader] = found.parts[lead]
        for name, path in zip(followers, moving):
            result.members[path] = Member(leader, WITH.format(lead), False)
            result._parts[path] = found.parts[name]


def _keep(
    result: Families, leader: str, lead: str, members: list[str], planned: dict[str, str],
    blocker: str,
) -> None:
    """The family stays whole, because blocker is not moving. leader is lead's full path."""
    for name in members:
        if name in planned:
            other = blocker if name == lead else lead
            result.members[planned[name]] = Member(
                None if name == lead else leader, KEPT_WITH.format(other), True)
            result._kept[planned[name]] = other


# --- Saved web pages ---

class _Listings:
    """Each folder is read once per plan."""

    def __init__(self, list_dir: ListDir) -> None:
        self._list_dir = list_dir
        self._cache: dict[str, tuple[list[str], list[str]]] = {}

    def get(self, folder: str) -> tuple[list[str], list[str]]:
        """(file names, folder names) in folder."""
        key = path_key(folder)
        if key not in self._cache:
            files: list[str] = []
            dirs: list[str] = []
            try:
                for name, is_dir in self._list_dir(folder):
                    (dirs if is_dir else files).append(name)
            except OSError:
                pass  # the plan's own files still group; members it does not list cannot be seen
            self._cache[key] = (files, dirs)
        return self._cache[key]


class _Pages:
    """Saved web pages, and the folders that stay with them."""

    def __init__(self, listings: _Listings, top: str | None) -> None:
        self._listings = listings
        self._top = None if top is None else path_key(top)
        self._kept: dict[str, tuple[str, str]] = {}  # folder key -> (folder, page)
        self._beside: dict[str, set[str]] = {}  # folder key -> names of its saved pages
        self._above: dict[str, str | None] = {}

    def look_in(self, folder: str) -> set[str]:
        """Names of the saved pages in folder. Their folders are remembered."""
        key = path_key(folder)
        if key not in self._beside:
            files, dirs = self._listings.get(folder)
            names: set[str] = set()
            for page, sub in saved_pages(files, dirs):
                names.add(page)
                kept = os.path.join(folder, sub)
                self._kept.setdefault(path_key(kept), (kept, os.path.join(folder, page)))
            self._beside[key] = names
        return self._beside[key]

    def above(self, folder: str) -> str | None:
        """The page of the outermost saved-page folder that is or holds this folder, or None.

        The walk goes up to top. Only a folder named like '<name>_files' makes its parent
        be read, so the one folder above top that can be read is top's own parent, and only
        when top itself is named like that.
        """
        visited: list[str] = []
        current = os.path.normpath(folder)
        outer: str | None = None
        while True:
            key = path_key(current)
            if key in self._above:
                outer = self._above[key]
                break
            visited.append(key)
            parent = os.path.dirname(current)
            if key not in self._kept and named_like_page_folder(os.path.basename(current)):
                if parent != current:
                    self.look_in(parent)
            if (self._top is None or parent == current or key == self._top
                    or not within(path_key(parent), self._top)):
                break
            current = parent
        # From the top down, so a page saved inside another page's folder answers to the
        # outer page, the one report() names.
        for key in reversed(visited):
            if outer is None and key in self._kept:
                outer = self._kept[key][1]
            self._above[key] = outer
        return outer

    def report(self) -> tuple[dict[str, str], dict[str, str]]:
        """The outermost kept folders within top: {folder: reason} and {folder: page}."""
        reasons: dict[str, str] = {}
        pages: dict[str, str] = {}
        kept: set[str] = set()
        for key in sorted(self._kept):  # a folder sorts before the folders inside it
            if self._top is not None and not within(key, self._top):
                continue  # beside the chosen folder, not in it
            # Look up each folder above, not each folder kept: thousands of saved pages in one
            # folder must not cost millions of comparisons.
            if any(p in kept for p in _parents(key)):
                continue
            kept.add(key)
            folder, page = self._kept[key]
            reasons[folder] = SAVED_PAGE
            pages[folder] = page
        return reasons, pages


def named_like_page_folder(name: str) -> bool:
    """A name the folder of a saved web page can have: 'page_files' or 'page.files'."""
    key = _key(name)
    # One test of the whole tuple first, because the scan asks this of every name it lists.
    return key.endswith(PAGE_FOLDER_SUFFIXES) and any(
        key.endswith(s) and len(key) > len(s) for s in PAGE_FOLDER_SUFFIXES)


# --- Names and paths ---

def _key(name: str) -> str:
    """Names with one key belong together: case and Unicode form do not count.

    Not safety.fold(), which tells whether two names are one file on this system: on Linux
    'Movie.mkv' and 'movie.en.srt' are two names, and still a film and its subtitles.
    """
    if name.isascii():
        return name.lower()  # the same as below for ASCII, and most names are
    return unicodedata.normalize('NFC', unicodedata.normalize('NFC', name).casefold())


def _one_name(name: str) -> str:
    """Two names with one key may be one file on some drive: Windows and macOS ignore case,
    and macOS also the Unicode form.

    Unlike _key() this keeps 'Straße' apart from 'STRASSE'. NTFS compares letter by letter
    and holds both side by side, so a family with both can still move.
    """
    return unicodedata.normalize('NFC', name).lower()


def _stem(name: str) -> str:
    return os.path.splitext(name)[0]


def _ext(name: str) -> str:
    return os.path.splitext(name)[1].lower()


def _split_name(name: str) -> tuple[str, str]:
    stem = _stem(name)
    return stem, name[len(stem):]


def path_key(path: str) -> str:
    """Two paths with one key are one file or folder, as this system compares paths."""
    return safety.fold(os.path.normcase(os.path.normpath(path)))


def _by_folder(paths: Iterable[str]) -> dict[str, tuple[str, list[tuple[str, str]]]]:
    """Path key of each folder -> (the folder as first given, (name, path) of each of its
    files in the given order)."""
    folders: dict[str, tuple[str, list[tuple[str, str]]]] = {}
    keys: dict[str, str] = {}  # each spelling of a folder is keyed once, not once per file
    for path in paths:
        folder, name = os.path.split(path)
        key = keys.get(folder)
        if key is None:
            key = keys[folder] = path_key(folder)
        folders.setdefault(key, (folder, []))[1].append((name, path))
    return folders


def within(key: str, top: str) -> bool:
    """True when key is top or below it. Both come from path_key()."""
    return key == top or key.startswith(top.rstrip(os.sep) + os.sep)


def _parents(key: str) -> Iterator[str]:
    """Every folder above key, the nearest first. key comes from path_key()."""
    parent = os.path.dirname(key)
    while parent != key:
        yield parent
        key, parent = parent, os.path.dirname(parent)


def _small(size_of: SizeOf, path: str) -> bool:
    """True when the file may be the video of a Live Photo, or its size is not known."""
    try:
        size = size_of(path)
    except OSError:
        return True
    return size is None or size <= LIVE_PHOTO_MAX_BYTES


def _common_folder(folders: list[str]) -> str | None:
    try:
        return os.path.commonpath(folders)
    except ValueError:
        return None  # different drives, or full and relative paths mixed
