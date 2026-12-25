"""Configuration management: load/save config, categories, recent folders."""

from __future__ import annotations

import contextlib
import copy
import errno
import json
import logging
import os
import shutil
import time
import unicodedata
import uuid
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from .safety import is_protected, link_below, reserved_part

logger = logging.getLogger(__name__)

ConfigDict = dict[str, Any]

# The settings of a new install say that they started with the rules below. Settings saved by
# an earlier version, and those of an install that kept the old rules (load_config), have no
# such mark. A blank destination stands for the folder of the rules the settings started with
# (default_destination): Documents is in Downloads/Documents with the rules below, and in
# Downloads/PDF with the old ones. No category can take the name, because a name cannot hold
# ':' (category_name_problem), and a value that is not a list is no category.
DEFAULTS_KEY = 'frostsweep:defaults'
NEW_DEFAULTS = 2  # the old rules were the first

# The rules a new install starts with, each with a folder of its own name. The catch-all,
# other_files, comes last and lists no type: it is where the files that fit no rule go when
# the user asks for them to move, each type in a folder of its own (Other/PSD).
DEFAULT_CONFIG: ConfigDict = {
    'images': ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic', '.svg', '.bmp', '.tiff',
               '.tif', '.heif', '.avif', '.jfif'],
    'documents': ['.pdf', '.docx', '.xlsx', '.pptx', '.txt', '.odt', '.rtf', '.doc', '.xls',
                  '.ppt', '.csv', '.ods', '.odp', '.md', '.epub'],
    'installers': ['.exe', '.msi', '.msix', '.appx', '.dmg', '.pkg', '.deb', '.rpm', '.appimage',
                   '.apk', '.iso'],
    'archives': ['.zip', '.7z', '.rar', '.tar', '.gz', '.tar.gz', '.tgz', '.bz2', '.xz', '.zst'],
    'music': ['.mp3', '.flac', '.wav', '.m4a', '.ogg', '.aac', '.wma', '.opus', '.aiff', '.aif'],
    'video': ['.mp4', '.mkv', '.mov', '.avi', '.webm', '.wmv', '.m4v', '.mpg', '.mpeg', '.3gp',
              '.srt'],
    'other_files': [],
    'images_location': os.path.expanduser("~/Downloads/Images"),
    'documents_location': os.path.expanduser("~/Downloads/Documents"),
    'installers_location': os.path.expanduser("~/Downloads/Installers"),
    'archives_location': os.path.expanduser("~/Downloads/Archives"),
    'music_location': os.path.expanduser("~/Downloads/Music"),
    'video_location': os.path.expanduser("~/Downloads/Video"),
    'other_files_location': os.path.expanduser("~/Downloads/Other"),
    DEFAULTS_KEY: NEW_DEFAULTS,
}

# The rules every install started with before the ones above. An install that has sorted files
# with them, and never saved rules of its own, keeps them: its files are already in these folders.
OLD_DEFAULT_CONFIG: ConfigDict = {
    'documents': ['.pdf', '.docx', '.doc', '.txt', '.xlsx', '.pptx', '.csv'],
    'image': ['.jpeg', '.jpg', '.webp', '.svg', '.png', '.gif', '.bmp', '.tiff'],
    'music': ['.mp3', '.wav', '.flac', '.aac', '.ogg'],
    'video': ['.mp4', '.mov', '.avi', '.mkv', '.wmv'],
    'setup_files': ['.exe', '.msi', '.dmg', '.deb', '.rpm'],
    'compressed_files': ['.zip', '.rar', '.7z', '.tar', '.gz'],
    'other_files': ['.psd', '.ai', '.eps'],
    'documents_location': os.path.expanduser("~/Downloads/PDF"),
    'image_location': os.path.expanduser("~/Downloads/Image"),
    'music_location': os.path.expanduser("~/Downloads/Music"),
    'video_location': os.path.expanduser("~/Downloads/Video"),
    'setup_files_location': os.path.expanduser("~/Downloads/EXE"),
    'compressed_files_location': os.path.expanduser("~/Downloads/ZIP"),
    'other_files_location': os.path.expanduser("~/Downloads/Other"),
}


def get_default_config(old: bool = False) -> ConfigDict:
    """A copy of the rules a new install starts with. With old=True, of the rules every install
    started with before those. A deep copy, so a change to it never changes the defaults."""
    return copy.deepcopy(OLD_DEFAULT_CONFIG if old else DEFAULT_CONFIG)


def category_key(name: str) -> str:
    """How a category name is stored: 'Setup Files' is 'setup_files'."""
    return '_'.join(name.lower().split())


def clean_extensions(extensions: list[str]) -> list[str]:
    """The types as the rule table reads them, so the settings show what will really match:
    'PDF' and '*.pdf' are saved as '.pdf', and each type once."""
    from .rules import clean_extensions as clean  # rules imports this module
    return clean(extensions)


def has_old_defaults(config: ConfigDict) -> bool:
    """True when the settings did not start with the rules a new install gets now: they carry
    no DEFAULTS_KEY, as settings saved by an earlier version do not."""
    mark = config.get(DEFAULTS_KEY)
    # A later version that changes the rules again counts on. Anything else, such as a mark
    # edited by hand into text, is no mark.
    return not (isinstance(mark, int) and not isinstance(mark, bool) and mark >= NEW_DEFAULTS)


def default_destination(name: str, old: bool = False) -> str:
    """The folder a category gets when the user leaves its destination blank.

    A category of the defaults gets its default folder. One that only the old defaults had,
    such as 'setup_files', gets the folder it got then (Downloads/EXE). With old, for settings
    that started with the old defaults (has_old_defaults), a category the old ones had gets the
    folder it got then first: there Documents stays in Downloads/PDF, beside what an earlier
    version sorted into it, and is not given a second folder.
    """
    key = f"{name}_location"
    first, then = (OLD_DEFAULT_CONFIG, DEFAULT_CONFIG) if old else (DEFAULT_CONFIG,
                                                                    OLD_DEFAULT_CONFIG)
    built_in = first.get(key, then.get(key))
    if not isinstance(built_in, str):
        built_in = os.path.expanduser(f"~/Downloads/{_label(name)}")
    return os.path.normpath(built_in)


def _label(name: str) -> str:
    """A category name as the Settings tab shows it: 'setup_files' is 'Setup Files'."""
    text = name.replace('_', ' ')

    def inside(at: int) -> bool:
        """Whether the letter there goes on with a word, also after an accent or an apostrophe."""
        before = text[at - 1] if at else ''
        return (before.isalpha() or unicodedata.category(before or ' ').startswith('M')
                or before in ("'", '’') and at > 1 and text[at - 2].isalpha())
    return ''.join(c if inside(at) else c.upper() for at, c in enumerate(text))


def category_name_problem(key: str) -> str | None:
    """Why a name, as category_key() makes it, cannot be a category. None if it can."""
    if not key:
        return "A category needs a name."
    if key.endswith('_location'):
        # The settings file keeps each folder under '<name>_location'.
        return f"'{_label(key)}' cannot be used as a category name."
    if any(c in key for c in '/\\:') or not key.strip('.'):
        # The default folder is Downloads/<name>. These names would lead out of it.
        return (f"'{_label(key)}' cannot be used as a category name. "
                "A name cannot hold /, \\ or :, or be only dots.")
    return None


def normalize_destination(raw: Any, name: str, resolve: bool = True,
                          old: bool = False) -> tuple[str, str | None]:
    """Return (path, None) or ('', message). Blank means the default. '~' is expanded.

    Never raises, because loading the settings at startup goes through here. resolve=False
    checks for system folders by the path as written and follows no link in it. old is
    has_old_defaults() of the settings the destination is for (default_destination).
    """
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        # Checked like a folder the user typed: the default is built from the name.
        raw = default_destination(name, old)
    label = _label(name)
    if not isinstance(raw, str):
        return '', f"The destination of '{label}' must be text."
    if '\0' in raw:
        # No system allows it in a path, and some Python versions raise on it.
        return '', (f"The destination of '{label}' must be a full path. "
                    "It holds a character that no path can hold.")
    path = os.path.expanduser(raw.strip())
    # Older Pythons call '\\folder' absolute on Windows, but it depends on the current drive.
    if not os.path.isabs(path) or (os.name == 'nt' and not os.path.splitdrive(path)[0]):
        return '', f"The destination of '{label}' must be a full path. '{raw}' is not one."
    path = os.path.normpath(path)
    if reserved_part(path):
        # Every later step would use another folder: to Windows 'docs.' is 'docs'.
        return '', (f"Windows reads the destination of '{label}' as another name: {path}. "
                    "Choose another folder.")
    try:
        protected = is_protected(path, resolve)
    except (OSError, ValueError) as e:
        # A check that resolves links asks the disk. A drive or share that does not answer
        # cannot be checked, and a move into it would fail anyway.
        return '', f"The destination of '{label}' cannot be checked: {e}"
    if protected:
        return '', (f"The destination of '{label}' must not be in a system, program or app data "
                    f"folder. '{path}' is in one.")
    return path, None


def destination_problems(config: ConfigDict, folder: str = '') -> list[str]:
    """Messages for every saved destination that is not safe to move files into.

    folder is the folder being sorted, if any. A destination that goes through a link inside it
    is refused before the other checks, because they resolve the destination, which follows
    the link.
    """
    problems: list[str] = []
    old = has_old_defaults(config)
    for name in get_categories(config):
        raw = config.get(f"{name}_location")
        if raw is None and name == 'other_files':
            continue  # organizer falls back to the default
        # The link check needs the folder the checks below resolve, which for a blank or padded
        # setting is not the text itself, so that folder is worked out first without resolving.
        path, error = normalize_destination(raw, name, resolve=False, old=old)
        if error is None:
            error = link_problem(folder, path, name)
        if error is None:
            path, error = normalize_destination(raw, name, old=old)
            if error is None and path != os.path.normpath(raw or ''):
                error = f"The destination of '{_label(name)}' is not set to a full path."
        if error:
            problems.append(error)
    return problems


def link_problem(folder: str, destination: Any, name: str) -> str | None:
    """Why the category name may not use destination in a run of folder, or None.

    The scan leaves links inside the folder being sorted alone, and the move must not go
    through one either: an archive can leave a link named like a destination folder, and it
    may point anywhere, even to another computer. A destination outside folder may be a link
    the user made, so only the part below folder is looked at, with lstat, from folder down.
    """
    if not folder or not isinstance(destination, str):
        return None
    link = link_below(folder, os.path.expanduser(destination))
    if link is None:
        return None
    return (f"The destination of '{_label(name)}' goes through a link inside the folder being "
            f"sorted: {link}. FrostSweep does not move files through links it finds there.")


def repair_destinations(config: ConfigDict) -> None:
    """Fix blank and '~' destinations saved by older versions.

    This version saves every destination as a full path, so a blank or missing one was saved
    by an earlier version or by hand. It gets the default folder of the rules the settings
    started with: in an earlier version's settings, Documents gets Downloads/PDF, where that
    version put such files, not a second folder. Relative and protected ones are kept as they
    are: the run refuses them by name, because guessing a new folder would move files
    somewhere the user never chose.
    """
    old = has_old_defaults(config)
    for name in get_categories(config):
        raw = config.get(f"{name}_location")
        # Not resolved: this runs at every start, and resolving would open any link a
        # destination goes through. Each run checks for links before it resolves anything.
        path, error = normalize_destination(raw, name, resolve=False, old=old)
        if error:
            logger.warning(error)
            continue
        if not (isinstance(raw, str) and raw.strip()):
            # Blank did not mean the default in older versions, so say where its files go now.
            logger.warning(f"The destination of '{_label(name)}' was blank, so its files now go "
                           f"to the default folder: {path}")
        config[f"{name}_location"] = path


def load_config(config_path: str, used_before: bool = False) -> ConfigDict:
    """The saved settings as they are. The defaults are used only when nothing usable is saved.

    Laying the file over the defaults would bring back every default category the user deleted.
    used_before says FrostSweep has already been used with this settings folder. Without a
    usable file it then keeps the old default rules, which it sorted with: a switch would send
    the same kind of file to a second folder. A new install gets the new ones.
    """
    try:
        saved = read_config(config_path)
    except (OSError, DamagedConfig) as e:
        logger.error(f"Failed to load config: {e}")
        saved = None
    return config_to_use(saved, used_before)


class DamagedConfig(Exception):
    """The settings file can be read, and holds no settings."""


def read_config(config_path: str, wait: float = 0) -> ConfigDict | None:
    """What the settings file holds, or None when there is no file, or one without any rules.

    Raises DamagedConfig when what it holds are no settings, such as half a file, and OSError
    when it cannot be read. Another program can hold the file for a moment, such as a backup, so
    this tries again for up to wait seconds first.
    """
    deadline = time.monotonic() + wait
    while True:
        try:
            with open(config_path, 'r') as f:
                loaded = json.load(f)
            break
        except FileNotFoundError:
            return None
        except (ValueError, RecursionError) as e:
            raise DamagedConfig(str(e)) from e
        except OSError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.1)
    if loaded == {}:
        return None  # someone emptied it to get the defaults
    if not isinstance(loaded, dict) or not any(isinstance(v, list) for v in loaded.values()):
        raise DamagedConfig("it holds no categories")
    return loaded


def _only_in(ours: ConfigDict, others: ConfigDict) -> tuple[set[str], set[str]]:
    """The categories and the folders that only the first of two sets of defaults has."""
    folders = {os.path.normpath(v) for k, v in ours.items() if k.endswith('_location')}
    return ({k for k, v in ours.items() if isinstance(v, list) and k not in others},
            folders - {os.path.normpath(v) for k, v in others.items() if k.endswith('_location')})


_OLD_CATEGORIES, _OLD_FOLDERS = _only_in(OLD_DEFAULT_CONFIG, DEFAULT_CONFIG)
_NEW_CATEGORIES, _NEW_FOLDERS = _only_in(DEFAULT_CONFIG, OLD_DEFAULT_CONFIG)


def had_old_defaults(config_path: str) -> bool | None:
    """Whether the settings in a damaged file started with the old default rules, by what is left
    of it: half a file can miss the mark of the new ones, which is at its end. None when nothing
    in it says so, when it has names of both kinds, as with a rule of the user's own, or when it
    cannot be read."""
    try:
        with open(config_path, 'rb') as f:
            text = f.read().decode('utf-8', 'replace')
    except OSError:
        return None
    if DEFAULTS_KEY in text:
        return False
    old, new = (any(json.dumps(name) in text for name in names)
                for names in (_OLD_CATEGORIES | _OLD_FOLDERS, _NEW_CATEGORIES | _NEW_FOLDERS))
    return old if old != new else None


def sorted_with_old_defaults(folders: Iterable[str]) -> bool | None:
    """The same by the folders that runs moved files to, those of the newest run first."""
    old, new = ({os.path.normcase(f) for f in some} for some in (_OLD_FOLDERS, _NEW_FOLDERS))
    for folder in folders:
        here, below = os.path.normcase(os.path.normpath(folder)), ''
        while here != below:
            if here in old or here in new:
                return here in old
            here, below = os.path.dirname(here), here
    return None


def config_to_use(saved: ConfigDict | None, used_before: bool = False) -> ConfigDict:
    """The settings to work with: the saved ones as read_config gives them, or the defaults."""
    if saved is None:
        config = get_default_config(old=used_before)
    else:
        config = dict(saved)
        if not isinstance(config.get('other_files'), list):
            config['other_files'] = []
    # Also gives every category without a destination its default folder.
    repair_destinations(config)
    return config


def keep_damaged(config_path: str) -> str:
    """Give the damaged settings file another name, beside its own, so that no save replaces it.
    Returns the new path. Raises OSError when it cannot be renamed."""
    kept = _name_beside(config_path, 'damaged')
    os.rename(config_path, kept)
    return kept


def keep_copy(config_path: str) -> str | None:
    """Copy the settings file beside its own, before rules replace it that were not made from what
    it holds. Returns the path of the copy, or None when there is no file. Raises OSError when it
    cannot be copied, and then leaves no half of a copy. Only this user may read the copy."""
    try:
        with open(config_path, 'rb') as f:
            held = f.read()
    except FileNotFoundError:
        return None
    kept = _name_beside(config_path, 'before')
    with open(kept, 'xb', opener=lambda path, flags: os.open(path, flags, 0o600)) as f:
        try:
            f.write(held)
            f.flush()
            os.fsync(f.fileno())
        except BaseException:
            f.close()
            with contextlib.suppress(OSError):
                os.unlink(kept)
            raise
    return kept


def _name_beside(config_path: str, why: str) -> str:
    """A name that nothing has yet, beside the settings file, with the date and time."""
    named = f"{config_path}.{why}-{datetime.now():%Y%m%d-%H%M%S}"
    free, n = named, 1
    while os.path.lexists(free):
        n += 1
        free = f"{named}-{n}"
    return free


def save_config(config_path: str, config: ConfigDict) -> None:
    """Raises OSError when the settings cannot be saved. The file is then as it was."""
    write_whole(config_path, json.dumps(config, indent=4))


def write_whole(path: str, text: str, encoding: str = 'utf-8', errors: str = 'strict',
                newline: str | None = None) -> None:
    """Write a file so that it holds either all of text or what it held before, also after a full
    disk or a power cut: the text goes to a file beside it first, which then takes its name.
    encoding, errors and newline are those of open()."""
    path = os.path.realpath(path)  # a link the user made to the file stays a link
    exists = os.path.exists(path)
    if exists and not os.access(path, os.W_OK):
        # macOS and Linux would replace a file that the user made read-only.
        raise PermissionError(errno.EACCES, os.strerror(errno.EACCES), path)
    part = f"{path}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with open(part, 'x', encoding=encoding, errors=errors, newline=newline) as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        if exists:
            shutil.copymode(path, part)
        _take_name(part, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.unlink(part)
        raise


def _take_name(part: str, path: str) -> None:
    """os.replace, tried for half a second. Windows refuses it while another program, such as a
    virus scanner, has the file open, which is over in a moment."""
    for left in range(5, -1, -1):
        try:
            os.replace(part, path)
            return
        except PermissionError:
            if os.name != 'nt' or not left:
                raise
            time.sleep(0.1)


def get_categories(config: ConfigDict) -> list[str]:
    categories = [k for k, v in config.items() if isinstance(v, list)]
    if 'other_files' not in categories:
        categories.append('other_files')
    return categories


def rule_warnings(config: ConfigDict) -> list[dict[str, Any]]:
    """What the settings page should point out about the saved rules, as rows with a code.

    'overlap': two or more categories list one type. Until it is in only one, its files go to
    the first of them, and the catch-all always comes last. 'never_matches': a type
    of three or more parts, such as '.js.map.gz'. Only the last two parts of a name are read,
    so no file can match it. Saving such settings still works, so an old file can be saved.
    """
    from .rules import compile_rules  # rules imports this module
    table = compile_rules(config)
    rows: list[dict[str, Any]] = []
    for extension, owners in table.overlaps.items():
        both = 'both ' if len(owners) == 2 else ''
        rows.append({'code': 'overlap', 'extension': extension, 'categories': list(owners),
                     'detail': f"{extension} is in {both}{_listing(owners)}. Keep it in one. "
                               f"Files go to '{_label(owners[0])}' for now."})
    for extension, rule in table.rules.items():
        if extension.count('.') > 2:
            owners = table.overlaps.get(extension, (rule.category,))
            rows.append({'code': 'never_matches', 'extension': extension,
                         'categories': list(owners),
                         'detail': f"{extension} in {_listing(owners)} has more than two parts. "
                                   "Only the last two parts of a name are read, so no file "
                                   "matches it."})
    return rows


def _listing(names: tuple[str, ...]) -> str:
    """Category names as a sentence lists them: 'Tax', 'Documents' and 'Letters'."""
    quoted = [f"'{_label(name)}'" for name in names]
    return quoted[0] if len(quoted) == 1 else f"{', '.join(quoted[:-1])} and {quoted[-1]}"


def add_category(
    config: ConfigDict,
    name: str,
    extensions: list[str],
    destination: str | None = None,
) -> tuple[ConfigDict, str | None]:
    key = category_key(name)
    if not key:
        return config, "Please enter a category name."
    if key == 'other_files':
        return config, "'other_files' is reserved as a catch-all."
    problem = category_name_problem(key)
    if problem:
        return config, problem
    categories = get_categories(config)
    if key in categories:
        return config, f"Category '{key}' already exists."
    config[key] = clean_extensions(extensions)
    config[f"{key}_location"] = ((destination or '').strip()
                                 or default_destination(key, has_old_defaults(config)))
    return config, None


def delete_category(
    config: ConfigDict, name: str,
) -> tuple[ConfigDict, str | None]:
    if name == 'other_files':
        return config, "Cannot delete the catch-all category."
    config.pop(name, None)
    config.pop(f"{name}_location", None)
    return config, None


def update_config_from_categories(
    category_data: list[dict[str, Any]],
    existing_config: ConfigDict | None = None,
) -> ConfigDict:
    """Merge category data into existing config (or build fresh if none provided).
    Each dict: {name, extensions: list[str], destination: str}

    Everything is checked before anything changes. Raises ValueError, naming the category, for a
    repeated name and for one category_name_problem() refuses. One saved by an older version is
    refused too, so the user sees which one to delete. A blank destination gets the default folder
    of the rules the settings started with. Everything that is no category, such as
    DEFAULTS_KEY, is kept as it is.
    """
    old = has_old_defaults(existing_config or {})
    cleaned: dict[str, tuple[list[str], str]] = {}
    for cat in category_data:
        key = category_key(str(cat.get('name') or ''))
        problem = category_name_problem(key)
        if problem:
            raise ValueError(problem)
        if key in cleaned:
            raise ValueError(f"There are two categories named '{_label(key)}'.")
        destination = str(cat.get('destination') or '').strip() or default_destination(key, old)
        cleaned[key] = (clean_extensions(cat.get('extensions') or []), destination)

    new_cfg: ConfigDict = dict(existing_config) if existing_config else {}
    # Remove old category keys that aren't in the new data
    old_categories = [k for k, v in new_cfg.items() if isinstance(v, list)]
    for old_cat in old_categories:
        if old_cat not in cleaned:
            new_cfg.pop(old_cat, None)
            new_cfg.pop(f"{old_cat}_location", None)
    # Apply new category data
    for key, (exts, destination) in cleaned.items():
        new_cfg[key] = exts
        new_cfg[f"{key}_location"] = destination
    if 'other_files' not in new_cfg:
        new_cfg['other_files'] = []
        new_cfg['other_files_location'] = default_destination('other_files', old)
    return new_cfg


def load_recent_folders(path: str) -> list[str]:
    try:
        if os.path.exists(path):
            with open(path, 'r') as f:
                data = json.load(f)
                if isinstance(data, list):
                    return data[:5]
        return []
    except (ValueError, OSError) as e:  # ValueError: not JSON, or not even text
        logger.warning(f"Failed to load recent folders: {e}")
        return []


def save_recent_folder(
    path: str, folder: str, current: list[str],
) -> list[str]:
    folders = list(current)
    if folder in folders:
        folders.remove(folder)
    folders.insert(0, folder)
    folders = folders[:5]
    try:
        write_whole(path, json.dumps(folders))
    except Exception as e:
        logger.warning(f"Failed to save recent folders: {e}")
    return folders
