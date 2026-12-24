"""Configuration management: load/save config, categories, recent folders."""

from __future__ import annotations

import json
import logging
import os
import re
from typing import Any

from .safety import is_protected, link_below, reserved_part

logger = logging.getLogger(__name__)

ConfigDict = dict[str, Any]

DEFAULT_CONFIG: ConfigDict = {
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


def get_default_config() -> ConfigDict:
    return dict(DEFAULT_CONFIG)


def category_key(name: str) -> str:
    """How a category name is stored: 'Setup Files' is 'setup_files'."""
    return '_'.join(name.lower().split())


def clean_extensions(extensions: list[str]) -> list[str]:
    exts = [e.strip() for e in extensions if e.strip()]
    return [e if e.startswith('.') else f'.{e}' for e in exts]


def default_destination(name: str) -> str:
    """The folder a category gets when the user leaves its destination blank."""
    built_in = DEFAULT_CONFIG.get(f"{name}_location")
    if not isinstance(built_in, str):
        built_in = os.path.expanduser(f"~/Downloads/{name.replace('_', ' ').title()}")
    return os.path.normpath(built_in)


def _label(name: str) -> str:
    """A category name as the Settings tab shows it: 'setup_files' is 'Setup Files'."""
    return re.sub(r'\b\w', lambda m: m.group().upper(), name.replace('_', ' '), flags=re.ASCII)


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


def normalize_destination(raw: Any, name: str, resolve: bool = True) -> tuple[str, str | None]:
    """Return (path, None) or ('', message). Blank means the default. '~' is expanded.

    Never raises, because loading the settings at startup goes through here. resolve=False
    checks for system folders by the path as written and follows no link in it.
    """
    if raw is None or (isinstance(raw, str) and not raw.strip()):
        # Checked like a folder the user typed: the default is built from the name.
        raw = default_destination(name)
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
    for name in get_categories(config):
        raw = config.get(f"{name}_location")
        if raw is None and name == 'other_files':
            continue  # organizer falls back to the default
        # The link check needs the folder the checks below resolve, which for a blank or padded
        # setting is not the text itself, so that folder is worked out first without resolving.
        path, error = normalize_destination(raw, name, resolve=False)
        if error is None:
            error = link_problem(folder, path, name)
        if error is None:
            path, error = normalize_destination(raw, name)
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

    Relative and protected ones are kept as they are: the run refuses them by name,
    because guessing a new folder would move files somewhere the user never chose.
    """
    for name in get_categories(config):
        raw = config.get(f"{name}_location")
        # Not resolved: this runs at every start, and resolving would open any link a
        # destination goes through. Each run checks for links before it resolves anything.
        path, error = normalize_destination(raw, name, resolve=False)
        if error:
            logger.warning(error)
            continue
        if not (isinstance(raw, str) and raw.strip()):
            # Blank did not mean the default in older versions, so say where its files go now.
            logger.warning(f"The destination of '{_label(name)}' was blank, so its files now go "
                           f"to the default folder: {path}")
        config[f"{name}_location"] = path


def load_config(config_path: str) -> ConfigDict:
    """The saved settings as they are. The defaults are used only when nothing usable is saved.

    Laying the file over the defaults would bring back every default category the user deleted.
    """
    config = get_default_config()
    try:
        if os.path.exists(config_path):
            with open(config_path, 'r') as f:
                loaded = json.load(f)
            if isinstance(loaded, dict) and any(isinstance(v, list) for v in loaded.values()):
                config = dict(loaded)
                if not isinstance(config.get('other_files'), list):
                    config['other_files'] = []
            else:
                logger.error("The settings file holds no categories, so the defaults are used.")
    except Exception as e:
        logger.error(f"Failed to load config: {e}")
    # Also gives every category without a destination its default folder.
    repair_destinations(config)
    return config


def save_config(config_path: str, config: ConfigDict) -> None:
    try:
        with open(config_path, 'w') as f:
            json.dump(config, f, indent=4)
    except Exception as e:
        logger.error(f"Failed to save config: {e}")


def get_categories(config: ConfigDict) -> list[str]:
    categories = [k for k, v in config.items() if isinstance(v, list)]
    if 'other_files' not in categories:
        categories.append('other_files')
    return categories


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
    config[f"{key}_location"] = (destination or '').strip() or default_destination(key)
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
    refused too, so the user sees which one to delete. A blank destination gets the default folder.
    """
    cleaned: dict[str, tuple[list[str], str]] = {}
    for cat in category_data:
        key = category_key(str(cat.get('name') or ''))
        problem = category_name_problem(key)
        if problem:
            raise ValueError(problem)
        if key in cleaned:
            raise ValueError(f"There are two categories named '{_label(key)}'.")
        destination = str(cat.get('destination') or '').strip() or default_destination(key)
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
        new_cfg['other_files_location'] = default_destination('other_files')
    return new_cfg


def load_recent_folders(path: str) -> list[str]:
    try:
        if os.path.exists(path):
            with open(path, 'r') as f:
                data = json.load(f)
                if isinstance(data, list):
                    return data[:5]
        return []
    except (json.JSONDecodeError, OSError) as e:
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
        with open(path, 'w') as f:
            json.dump(folders, f)
    except Exception as e:
        logger.warning(f"Failed to save recent folders: {e}")
    return folders
