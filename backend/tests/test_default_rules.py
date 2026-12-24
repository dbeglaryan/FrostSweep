"""E8: a new install starts with the rules Images, Documents, Installers, Archives, Music and
Video, each with a folder of its own name. Settings that exist keep everything they hold, and
an install that already sorted with the old rules keeps those.

Everything happens under tmp_path. The default folders are only ever compared as text.
"""
import json
import os
import runpy
import sys

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import journal, safety
from core.config import (
    clean_extensions, get_categories, get_default_config, load_config, save_config,
)
from core.scanner import split_unknown

CATCH_ALL = 'other_files'
NEW_RULES =['images', 'documents', 'installers', 'archives', 'music', 'video', CATCH_ALL]
OLD_RULES = ['documents', 'image', 'music', 'video', 'setup_files', 'compressed_files', CATCH_ALL]
# Where the types of each old rule go with the new ones.
OLD_TO_NEW = {'documents': 'documents', 'image': 'images', 'music': 'music', 'video': 'video',
              'setup_files': 'installers', 'compressed_files': 'archives'}
A_RUN = os.path.join('runs', '000001-0a1b2c3d.jsonl')  # named as journal.start names a run
# The old defaults as earlier versions saved them, written out so that the guards below do not
# depend on the code they check.
OLD_TYPES = {
    'documents': ['.pdf', '.docx', '.doc', '.txt', '.xlsx', '.pptx', '.csv'],
    'image': ['.jpeg', '.jpg', '.webp', '.svg', '.png', '.gif', '.bmp', '.tiff'],
    'music': ['.mp3', '.wav', '.flac', '.aac', '.ogg'],
    'video': ['.mp4', '.mov', '.avi', '.mkv', '.wmv'],
    'setup_files': ['.exe', '.msi', '.dmg', '.deb', '.rpm'],
    'compressed_files': ['.zip', '.rar', '.7z', '.tar', '.gz'],
    'other_files': ['.psd', '.ai', '.eps'],
}
OLD_FOLDERS = {'documents': 'PDF', 'image': 'Image', 'music': 'Music', 'video': 'Video',
               'setup_files': 'EXE', 'compressed_files': 'ZIP', 'other_files': 'Other'}


def compile_rules(config):
    # Imported here, not at the top, so that the guards below also run against a backend from
    # before the rule table, and show that they held there too.
    from core.rules import compile_rules as compile_table
    return compile_table(config)


def as_loaded(config):
    """config as load_config gives it back: every folder written the system's way."""
    return {k: os.path.normpath(v) if k.endswith('_location') else v for k, v in config.items()}


def old_defaults():
    config = {name: list(types) for name, types in OLD_TYPES.items()}
    config.update({f'{name}_location': os.path.expanduser(f'~/Downloads/{folder}')
                   for name, folder in OLD_FOLDERS.items()})
    return as_loaded(config)


def put(root, names):
    for name in names:
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(name.encode('utf-8'))


# --- The new rules ---

def test_a_new_install_has_the_new_rules_each_with_a_folder_of_its_name():
    config = get_default_config()
    assert get_categories(config) == NEW_RULES
    assert {n: config[f'{n}_location'] for n in NEW_RULES} == {
        **{n: os.path.expanduser(f'~/Downloads/{n.title()}') for n in NEW_RULES[:-1]},
        CATCH_ALL: os.path.expanduser('~/Downloads/Other'),
    }


def test_the_new_rules_overlap_nowhere_and_every_type_can_match():
    config = get_default_config()
    table = compile_rules(config)
    assert dict(table.overlaps) == {}
    for name in NEW_RULES[:-1]:
        assert config[name] == clean_extensions(config[name]), name  # saved as they are read
        for ext in config[name]:
            assert table.match('file' + ext).category == name, ext
            # Never the end of an unfinished download or of a folder that must stay whole. A
            # .pkg folder is an old macOS installer and stays whole; a .pkg file is sorted.
            assert not ext.endswith(safety.PARTIAL_SUFFIXES + safety.PROJECT_MARKER_SUFFIXES), ext
            assert ext == '.pkg' or not ext.endswith(safety.BUNDLE_SUFFIXES), ext


def test_every_type_the_old_rules_sorted_is_sorted_by_the_new_ones():
    old, table = get_default_config(old=True), compile_rules(get_default_config())
    assert sorted(OLD_TO_NEW) == sorted(OLD_RULES[:-1])
    for name, new in OLD_TO_NEW.items():
        for ext in old[name]:
            assert table.match('file' + ext).category == new, ext


def test_files_that_fit_no_rule_can_stay_where_they_are():
    """The old Other Files rule listed .psd, .ai and .eps, so those moved even when the user
    asked to leave the files that fit no rule alone. The new one lists nothing, so they stay;
    when they do move, they go to Other/PSD and so on, as before."""
    config = get_default_config()
    assert config[CATCH_ALL] == []
    names = ['design.psd', 'logo.ai', 'vector.eps']
    assert split_unknown(names, config) == ([], names)
    m = compile_rules(config).match('design.psd')
    assert m.destination == os.path.join(config['other_files_location'], 'PSD')


@pytest.fixture()
def client(tmp_path, monkeypatch):
    """The app with the new rules, each folder moved into tmp_path/out."""
    config = get_default_config()
    for key in config:
        if key.endswith('_location'):
            config[key] = str(tmp_path / 'out' / key[:-len('_location')])
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'),
        '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': config,
        '_recent_folders': [],
        '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    cwd = tmp_path / 'cwd'  # anything written beside the working folder stays in tmp_path
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    return TestClient(app_module.app)


def test_a_pkg_file_is_an_installer_and_a_pkg_folder_stays_whole(client, tmp_path):
    src = tmp_path / 'src'
    put(src, ['App.pkg', os.path.join('old', 'Legacy.pkg', 'Contents', 'Info.plist')])
    r = client.post('/api/preview', json={'folder': str(src), 'recursive': True})
    assert r.status_code == 200, r.text
    plan = r.json()
    assert [(os.path.basename(i['source']), i['category']) for i in plan['items']] == [
        ('App.pkg', 'installers')]
    [kept] = plan['left_alone']['items']
    assert (kept['path'], kept['kind'], kept['code']) == (
        str(src / 'old' / 'Legacy.pkg'), 'folder', 'app')


def test_the_settings_page_shows_a_new_install_the_new_rules(client, tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, '_app_config', load_config(str(tmp_path / 'none.json')))
    reply = client.get('/api/config').json()
    assert reply['categories'] == NEW_RULES and reply['warnings'] == []


# --- Which rules an install starts with ---

def test_without_saved_rules_a_new_install_gets_the_new_ones_and_a_used_one_the_old(tmp_path):
    path = str(tmp_path / 'frostsweep_config.json')
    assert load_config(path) == as_loaded(get_default_config())
    assert load_config(path, used_before=True) == old_defaults()
    assert as_loaded(get_default_config(old=True)) == old_defaults()


def test_unusable_saved_rules_are_replaced_the_same_way(tmp_path):
    path = tmp_path / 'frostsweep_config.json'
    path.write_text('{"not": "rules"}')
    assert get_categories(load_config(str(path))) == NEW_RULES
    assert get_categories(load_config(str(path), used_before=True)) == OLD_RULES
    assert path.read_text() == '{"not": "rules"}'  # never overwritten by a load


SAVED = {
    'old-defaults': old_defaults,
    'own-rules': lambda: as_loaded({
        'scans': ['.tif'], 'scans_location': os.path.join(os.sep, 'sorted', 'Scans'),
        'images': ['.png'], 'images_location': os.path.join(os.sep, 'sorted', 'Pictures'),
        'other_files': ['.psd'], 'other_files_location': os.path.join(os.sep, 'sorted', 'Rest'),
    }),
}


@pytest.mark.parametrize('saved', SAVED)
def test_saved_rules_are_kept_exactly(tmp_path, saved):
    """Guard: holds before and after E8. Names, types, order and folders stay as saved, even
    when they are the old defaults."""
    path = str(tmp_path / 'frostsweep_config.json')
    save_config(path, SAVED[saved]())
    loaded = load_config(path)
    assert loaded == SAVED[saved]() and list(loaded) == list(SAVED[saved]())


@pytest.mark.parametrize('saved', SAVED)
def test_saved_rules_are_kept_exactly_in_an_install_used_before(tmp_path, saved):
    path = str(tmp_path / 'frostsweep_config.json')
    save_config(path, SAVED[saved]())
    assert load_config(path, used_before=True) == SAVED[saved]()


def test_only_the_record_of_a_run_is_a_sign_of_use(tmp_path):
    runs = tmp_path / 'runs'
    assert not journal.has_runs(str(runs))  # no folder at all
    runs.mkdir()
    (runs / 'lock').write_bytes(b'')  # the app makes these when it first asks about Undo
    (runs / 'notes.jsonl').write_text('')  # not named like a run
    assert not journal.has_runs(str(runs))
    (tmp_path / A_RUN).write_text('')
    assert journal.has_runs(str(runs))
    (tmp_path / 'a file').write_text('')
    assert not journal.has_runs(str(tmp_path / 'a file'))  # not a folder: no run, no error


def start(config_dir, monkeypatch):
    """main.py as Electron starts it, up to where it would begin to answer requests."""
    import uvicorn
    monkeypatch.setattr(uvicorn, 'run', lambda app, **options: None)
    monkeypatch.setattr(sys, 'argv', ['main.py', '--port', '12345', '--config-dir', str(config_dir)])
    return runpy.run_path(app_module.__file__, run_name='__main__')


def saved_rules(config_dir):
    return json.loads((config_dir / 'frostsweep_config.json').read_text())


def test_a_new_install_saves_the_new_rules_when_it_first_starts(tmp_path, monkeypatch):
    state = start(tmp_path, monkeypatch)
    assert saved_rules(tmp_path) == state['_app_config'] == as_loaded(get_default_config())


@pytest.mark.parametrize('trace', ['recent_folders.json', A_RUN])
def test_an_install_used_before_keeps_the_old_rules_if_it_never_saved_any(
        tmp_path, monkeypatch, trace):
    """Its files are already in Downloads/PDF, Image and so on. The new rules would send the
    same kind of file to a second folder."""
    (tmp_path / trace).parent.mkdir(parents=True, exist_ok=True)
    (tmp_path / trace).write_text('[]')
    state = start(tmp_path, monkeypatch)
    assert saved_rules(tmp_path) == state['_app_config'] == old_defaults()


def test_a_runs_folder_alone_is_no_sign_of_use(tmp_path, monkeypatch):
    (tmp_path / 'runs').mkdir()
    (tmp_path / 'runs' / 'lock').write_bytes(b'')
    assert get_categories(start(tmp_path, monkeypatch)['_app_config']) == NEW_RULES


def test_a_new_install_keeps_the_new_rules_once_it_has_been_used(tmp_path, monkeypatch):
    start(tmp_path, monkeypatch)
    (tmp_path / 'recent_folders.json').write_text('[]')  # it was used, and no rules were saved
    (tmp_path / A_RUN).parent.mkdir()
    (tmp_path / A_RUN).write_text('')
    assert get_categories(start(tmp_path, monkeypatch)['_app_config']) == NEW_RULES


def test_starting_never_rewrites_saved_rules(tmp_path, monkeypatch):
    """Guard: holds before and after E8."""
    path = tmp_path / 'frostsweep_config.json'
    text = json.dumps(old_defaults(), indent=2)  # not the form save_config writes
    path.write_text(text)
    (tmp_path / 'recent_folders.json').write_text('[]')
    state = start(tmp_path, monkeypatch)
    assert path.read_text() == text
    assert state['_app_config'] == old_defaults()
