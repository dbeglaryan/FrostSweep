"""Where each file goes: the categories compiled once per plan into one table of rules.

Preview, dry run, the run and the scan statistics all ask the same table, so they agree about
every file, and each file costs a few dictionary lookups instead of a walk through every
category's list. The table works on names alone and never touches the disk. When a name gives
no type a category lists, organizer.ContentTypes may read the file's first bytes and ask the
table for the rule of the type they show (RuleTable.by_content).
"""

from __future__ import annotations

import os
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass, field, replace
from types import MappingProxyType
from typing import Literal

from . import safety
from .config import ConfigDict, default_destination, get_categories, has_old_defaults
from .scanner import file_ext

CATCH_ALL = 'other_files'
UNKNOWN = 'UNKNOWN'  # the catch-all's folder for files that have no type

# Longer than any real file type. A longer "type" is the end of a name such as
# 'v2.final-draft-for-review', and its folder must not push the path past what Windows allows.
MAX_FOLDER_NAME = 32

# How a file was matched. Every kind but 'extension' deserves a note in the plan. Written like
# the API's other codes, because the plan sends it as one. 'content' is the one the table never
# gives by itself: the file's first bytes showed a listed type that its name did not.
How = Literal['extension', 'compound', 'tar', 'numbered', 'unlisted', 'no_type', 'content']

# Characters Windows refuses, and the ASCII control characters. str.translate swaps them at C
# speed, and most names are plain ASCII, so only the rest is looked at one character at a time.
_REFUSED_ASCII = '<>:"/\\|?*' + ''.join(map(chr, range(32))) + '\x7f'
_ASCII_FIX = str.maketrans(_REFUSED_ASCII, '_' * len(_REFUSED_ASCII))
# Unicode categories that never belong in a folder name: control characters (Cc), invisible
# format marks such as a right-to-left override that makes a name read as something else (Cf),
# halves of a character that is not valid Unicode (Cs, FS-054), and line and paragraph
# separators (Zl, Zp), which break a name across lines wherever it is shown.
_INVISIBLE = frozenset({'Cc', 'Cf', 'Cs', 'Zl', 'Zp'})
# Dots and every kind of space (Unicode's Zs). Windows drops trailing ones, a leading dot hides
# a folder on macOS and Linux, and a space nobody can see makes two folders look like one.
_TRIM = ('. \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a'
         '\u202f\u205f\u3000')
# The longest name Windows can mistake for another folder's 8.3 short name, such as ABCDEF~1.
_SHORT_NAME = 12
_TAR = ('.tar', '.tgz')
# What a tar is packed with. Only these make 'x.tar.<last>' a packed archive. 'x.tar.scr' is a
# program and 'x.tar.lnk' a shortcut whatever the name says, and 'x.tar.sig' is no archive.
_TAR_PACKERS = frozenset({
    '.gz', '.bz2', '.bz', '.xz', '.zst', '.zstd', '.lz4', '.lz', '.lzma', '.lzo', '.z', '.br',
    '.sz', '.lrz', '.gpg', '.pgp', '.age',
})


@dataclass(frozen=True)
class Rule:
    category: str
    destination: str | None


@dataclass(frozen=True)
class Match:
    """Where one file goes, and why."""

    category: str
    destination: str | None  # None when the category has no folder: the file cannot move
    suffix: str  # the extension that decided: lower case, composed (NFC), with its dot; '' if none
    how: How
    subfolder: str = ''  # catch-all only: the folder for this type, safe on every OS
    # 'content' only: the type the file's own name gives, as suffix is written, such as '.php'
    # for download.php, or '' when it gives none, as for invoice. None when the name decided.
    name_type: str | None = None

    @property
    def listed(self) -> bool:
        """False when no category lists the type, so the file only fell to the catch-all."""
        return self.how not in ('unlisted', 'no_type')

    @property
    def folder_renamed(self) -> bool:
        """True when the type's folder needed a safer name than the type, as AUX_ for .aux."""
        plain = unicodedata.normalize('NFC', self.suffix.lstrip('.').upper()) or UNKNOWN
        return bool(self.subfolder) and self.subfolder != plain


@dataclass(frozen=True)
class RuleTable:
    """The categories as one lookup table. Build it with compile_rules. It never changes."""

    rules: Mapping[str, Rule]  # extension -> the first category that lists it
    destinations: Mapping[str, str | None]  # category -> its folder, in the order of the rules
    overlaps: Mapping[str, tuple[str, ...]]  # extension -> every category that lists it, winner first
    catch_all_location: str
    suffixes: frozenset[str]  # every listed extension, for scanner.file_ext
    # Worked out once from rules: the last part of each two-part extension, so most names are
    # split only once, and the listed extension that stands for a tar archive.
    _two_part_ends: frozenset[str] = field(init=False, repr=False, compare=False)
    _tar: str | None = field(init=False, repr=False, compare=False)
    # A plan asks the same few questions thousands of times, and a Match never changes.
    _matches: dict[tuple[str, How], Match] = field(
        default_factory=dict, init=False, repr=False, compare=False)
    _by_last: dict[str, Match] = field(default_factory=dict, init=False, repr=False, compare=False)
    _by_content: dict[tuple[str, str], Match] = field(
        default_factory=dict, init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        ends = frozenset('.' + s.rsplit('.', 1)[1] for s in self.rules if s.count('.') > 1)
        object.__setattr__(self, '_two_part_ends', ends)
        object.__setattr__(self, '_tar', _tar_suffix(self.rules))

    def match(self, name: str) -> Match:
        """Where the file called name goes. A path works too: only its last part counts."""
        root, last = os.path.splitext(name)
        last = _fold(last)
        found = self._find(root, last)
        if found is None and last[1:].isdigit():
            # A numbered copy or part goes with its type: app.log.1, movie.7z.001. isdigit is
            # scanner.file_ext's test too, so both agree about what counts as a number.
            inner_root, inner_last = os.path.splitext(root)
            inner = self._find(inner_root, _fold(inner_last))
            if inner is not None:
                found = inner[0], 'numbered'
        if found is None:
            return self._to_catch_all(name, last)
        return self._to_rule(found)

    def by_content(self, suffix: str, name_type: str = '') -> Match:
        """The rule for a file whose first bytes show suffix, a type a category lists
        (sniff.type_by_content gives only such types). Its how is 'content'. name_type is the
        type the file's own name gives, the suffix of its match by name: '.php' for
        download.php, '' for invoice. The plan says both."""
        match = self._by_content.get((suffix, name_type))
        if match is None:
            match = replace(self._to_rule((suffix, 'content')), name_type=name_type)
            self._by_content[suffix, name_type] = match
        return match

    def _find(self, root: str, last: str) -> tuple[str, How] | None:
        """The listed extension that decides a name split into root and last. Two parts at most."""
        inner = ''
        if last in self._two_part_ends:
            inner = _fold(os.path.splitext(root)[1])
            if inner and inner + last in self.rules:
                return inner + last, 'compound'  # '.tar.gz' before '.gz'
        if last in self.rules:
            return last, 'extension'  # an inner part never overrides: invoice.pdf.exe is a program
        if self._tar is not None and last in _TAR_PACKERS:
            if (inner or _fold(os.path.splitext(root)[1])) == '.tar':
                return self._tar, 'tar'  # packed with something no category lists: site.tar.lz4
        return None

    def _to_rule(self, found: tuple[str, How]) -> Match:
        match = self._matches.get(found)
        if match is None:
            suffix, how = found
            rule = self.rules[suffix]
            if rule.category == CATCH_ALL:
                match = self._catch_all_match(suffix, how)
            else:
                match = Match(rule.category, rule.destination, suffix, how)
            self._matches[found] = match
        return match

    def _to_catch_all(self, path: str, last: str) -> Match:
        # Depends only on the last suffix, because no category lists it.
        match = self._by_last.get(last)
        if match is None:
            # FS-T3: a number or a space after the dot is no type. last is file_ext's answer
            # whenever file_ext finds a type, because no listed extension matched.
            own = last if file_ext(path, self.suffixes) else ''
            match = self._catch_all_match(own, 'unlisted' if own else 'no_type')
            self._by_last[last] = match
        return match

    def _catch_all_match(self, suffix: str, how: How) -> Match:
        # The catch-all sorts by type into a folder named after it, as it always has.
        folder = safe_folder_name(suffix.lstrip('.').upper())
        return Match(CATCH_ALL, os.path.join(self.catch_all_location, folder), suffix, how, folder)


def compile_rules(categories: ConfigDict) -> RuleTable:
    """Build the table from the settings: '<name>': [extensions] and '<name>_location': folder.

    Categories keep the settings' order, except the catch-all, which goes last so that a
    category the user made for one of its types wins (X11-08). An extension that two
    categories list goes to the first one and is reported in overlaps.
    """
    names = [n for n in get_categories(categories) if n != CATCH_ALL] + [CATCH_ALL]
    catch_all = (_location(categories, CATCH_ALL)
                 or default_destination(CATCH_ALL, has_old_defaults(categories)))
    rules: dict[str, Rule] = {}
    destinations: dict[str, str | None] = {}
    listed_by: dict[str, list[str]] = {}
    for name in names:
        rule = Rule(name, catch_all if name == CATCH_ALL else _location(categories, name))
        destinations[name] = rule.destination
        for suffix in clean_extensions(categories.get(name)):
            rules.setdefault(suffix, rule)
            listed_by.setdefault(suffix, []).append(name)
    overlaps = {suffix: tuple(owners) for suffix, owners in listed_by.items() if len(owners) > 1}
    return RuleTable(
        rules=MappingProxyType(rules),
        destinations=MappingProxyType(destinations),
        overlaps=MappingProxyType(overlaps),
        catch_all_location=catch_all,
        suffixes=frozenset(rules),
    )


def two_part_type(name: str, match: Match) -> str | None:
    """The two parts of name that the table read as one type, such as '.tar.gz' for a listed
    two-part extension or '.tar.lz4' for a packed tar, also before a number, as in
    'backup.tar.gz.001'. None for every other match."""
    if match.how == 'compound':
        return match.suffix
    if match.how == 'tar':
        return '.tar' + _fold(os.path.splitext(name)[1])
    if match.how == 'numbered':
        # The type before the number decided, and match.suffix is the listed type it gave.
        # Two dots: a listed two-part type. A tar's listed type before a packer: a packed tar,
        # because rule 3 is the only way to that type from a packer.
        root, last = os.path.splitext(os.path.splitext(name)[0])
        if match.suffix.count('.') > 1:
            return match.suffix
        packer = _fold(last)
        if (match.suffix in _TAR and packer in _TAR_PACKERS
                and _fold(os.path.splitext(root)[1]) == '.tar'):
            return '.tar' + packer
    return None


def _location(config: ConfigDict, name: str) -> str | None:
    # Used as saved, as the organizer always did. config.destination_problems refuses a bad
    # folder before any plan is made; an older settings file may still lack the catch-all's.
    raw = config.get(f"{name}_location")
    return raw if isinstance(raw, str) and raw.strip() else None


def _tar_suffix(rules: Mapping[str, Rule]) -> str | None:
    """The listed extension a packed tar goes with: '.tar', else '.tgz'. As everywhere else,
    a category the user made wins over the catch-all (X11-08)."""
    listed = [s for s in _TAR if s in rules]
    return next((s for s in listed if rules[s].category != CATCH_ALL), next(iter(listed), None))


def clean_extensions(extensions: object) -> list[str]:
    """Folded, one leading dot, no blanks, each once. Items that are not text are skipped.

    The one cleaning of a list of types: the table matches with it, and the settings save
    with it (config.clean_extensions), so what is saved is what matches. Text pasted into the
    settings can carry marks nobody sees, such as a zero-width space, and many people write a
    type as '*.pdf'. Neither may leave a saved type that never matches.
    """
    if not isinstance(extensions, list):
        return []
    cleaned: dict[str, None] = {}  # a dict keeps the order the user gave
    for item in extensions:
        if isinstance(item, str):
            body = _fold(_visible(item)).strip().lstrip('*.').rstrip('. ')
            if body:
                cleaned['.' + body] = None
    return list(cleaned)


def _fold(text: str) -> str:
    """text as the table compares types: lower case and composed (NFC). macOS often stores 'é'
    as 'e' and a separate accent, and both spellings must find one rule and one folder."""
    text = text.lower()
    return text if text.isascii() else unicodedata.normalize('NFC', text)


def _visible(text: str) -> str:
    """text without the characters in _INVISIBLE."""
    if text.isascii() and text.isprintable():
        return text
    return ''.join(c for c in text if unicodedata.category(c) not in _INVISIBLE)


def safe_folder_name(name: str) -> str:
    """name, made usable as a folder name on Windows, macOS and Linux.

    Characters Windows refuses and invisible ones become '_'. The name is composed (NFC), so
    one name is spelled one way everywhere. Dots and spaces at either end go: Windows drops
    trailing ones, and a leading dot hides a folder on macOS and Linux, where the next scan
    would skip it. A device name such as AUX or COM1, alone or before an extension, gets '_'
    after it, because Windows would open the device instead. A name is cut to
    MAX_FOLDER_NAME characters, and an empty one becomes UNKNOWN. In a name short enough to
    be an 8.3 short name, '~' becomes '_': Windows would take ABCDEF~1 for the short name of
    a folder already there, such as ABCDEFGHIJ, and put files in it.
    """
    # Cut before the device check: cutting 'CON    x' can leave 'CON'.
    cleaned = _replace_refused(name).strip(_TRIM)[:MAX_FOLDER_NAME].rstrip(_TRIM)
    if safety.is_device_name(cleaned):
        stem, dot, rest = cleaned.partition('.')
        # Cut again, so the name stays the same when it is made safe a second time.
        cleaned = f"{stem.rstrip(' ')}_{dot}{rest}"[:MAX_FOLDER_NAME].rstrip(_TRIM)
    if len(cleaned) <= _SHORT_NAME:
        cleaned = cleaned.replace('~', '_')
    return cleaned or UNKNOWN


def _replace_refused(name: str) -> str:
    """name, composed, with the characters Windows refuses and the invisible ones as '_'."""
    name = name.translate(_ASCII_FIX)
    if name.isascii():
        return name
    # A '_' never combines with a neighbour, so the result stays composed.
    name = unicodedata.normalize('NFC', name)
    return ''.join('_' if unicodedata.category(c) in _INVISIBLE else c for c in name)
