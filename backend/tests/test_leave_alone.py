"""FS-T3: FrostSweep must leave alone what must not be moved.

Everything happens under tmp_path. No test here may use the real Downloads folder.
"""
import json
import logging
import os
import subprocess
import sys
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

import main as app_module
from core import journal
from core.config import get_default_config
from core.organizer import organize_files, undo_moves, undo_run
from core.scanner import iter_files

WINDOWS = os.name == 'nt'
windows_only = pytest.mark.skipif(not WINDOWS, reason="Windows file attributes and junctions")
BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def put(path, text='x'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def tree(root):
    """Every file and folder under root, with file contents."""
    return {p.relative_to(root).as_posix(): p.read_bytes() if p.is_file() else None
            for p in root.rglob('*')}


def names(paths, root):
    return sorted(os.path.relpath(p, root).replace('\\', '/') for p in paths)


def set_attributes(path, value):
    import ctypes
    assert ctypes.windll.kernel32.SetFileAttributesW(str(path), value)


@pytest.fixture()
def out(tmp_path):
    return tmp_path / 'out'


@pytest.fixture()
def client(tmp_path, out, monkeypatch):
    config = get_default_config()
    for key in config:
        if key.endswith('_location'):
            config[key] = str(out / key[:-len('_location')])
    # The undo journal goes to tmp_path/runs, beside the settings file.
    monkeypatch.setattr(app_module, '_config_path', str(tmp_path / 'config.json'))
    monkeypatch.setattr(app_module, '_recent_path', str(tmp_path / 'recent.json'))
    monkeypatch.setattr(app_module, '_app_config', config)
    monkeypatch.setattr(app_module, '_recent_folders', [])
    monkeypatch.setattr(app_module, '_plan', None)
    # A run that writes relative to the working folder must be visible to the test.
    cwd = tmp_path / 'cwd'
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    return TestClient(app_module.app)


def organize(client, folder, recursive=False, **extra):
    r = client.post('/api/organize', json={'folder': str(folder), 'recursive': recursive, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def save_destinations(client, **destinations):
    return client.put('/api/config', json={'categories': [
        {'name': n, 'extensions': ['.' + n], 'destination': d} for n, d in destinations.items()]})


# --- FS-005: folder names are literal ---

def test_brackets_never_reach_a_sibling_folder(client, tmp_path):
    put(tmp_path / 'Taxes [2]' / 'mine.pdf')
    other = put(tmp_path / 'Taxes 2' / 'other.pdf')
    result = organize(client, tmp_path / 'Taxes [2]')
    assert other.exists()
    assert [os.path.basename(m[0]) for m in result['moves']] == ['mine.pdf']


def test_brackets_in_folder_or_parent_are_scanned(tmp_path):
    put(tmp_path / 'Trip [2024]' / 'in' / 'a.jpg')
    put(tmp_path / 'Trip [2024]' / 'b.jpg')
    assert len(iter_files(str(tmp_path / 'Trip [2024]' / 'in'))) == 1
    assert len(iter_files(str(tmp_path / 'Trip [2024]'))) == 1


# --- FS-006: units stay whole ---

def test_recursive_run_keeps_units_whole(client, tmp_path):
    src = tmp_path / 'src'
    put(src / 'loose.pdf')
    put(src / 'trip' / 'photo.jpg')
    put(src / 'repo' / '.git' / 'HEAD')
    put(src / 'repo' / 'docs' / 'manual.pdf')
    put(src / 'node' / 'package.json')
    put(src / 'node' / 'img' / 'logo.png')
    put(src / 'dotnet' / 'Thing.sln')
    put(src / 'dotnet' / 'readme.txt')
    put(src / 'My.app' / 'Contents' / 'icon.png')
    put(src / 'stray' / 'node_modules' / 'lib' / 'readme.txt')
    put(src / 'portable' / 'tool.exe')
    put(src / 'portable' / 'tool.dll')
    put(src / 'portable' / 'help.pdf')
    before = tree(src)

    result = organize(client, src, recursive=True)

    assert names([m[0] for m in result['moves']], src) == ['loose.pdf', 'trip/photo.jpg']
    after = tree(src)
    assert {k: v for k, v in before.items() if k not in ('loose.pdf', 'trip/photo.jpg')} == after
    kept = {i['path'].rsplit(os.sep, 1)[-1]: i['reason']
            for i in result['left_alone']['items'] if i['kind'] == 'folder'}
    assert kept == {'repo': 'project', 'node': 'project', 'dotnet': 'project',
                    'My.app': 'app', 'node_modules': 'app', 'portable': 'app'}


@pytest.mark.parametrize('recursive', [False, True])
def test_chosen_project_root_is_left_alone(client, tmp_path, recursive):
    src = tmp_path / 'proj'
    put(src / 'package.json')
    put(src / 'notes.txt')
    before = tree(src)
    result = organize(client, src, recursive=recursive)
    assert tree(src) == before
    assert result['left_alone']['items'][0]['detail'] == 'package.json'


def test_chosen_bundle_is_left_alone(tmp_path):
    put(tmp_path / 'My.app' / 'Contents' / 'icon.png')
    assert iter_files(str(tmp_path / 'My.app'), recursive=True) == []


def test_loose_installer_and_dll_do_not_block_the_chosen_folder(client, tmp_path):
    put(tmp_path / 'src' / 'setup.exe')
    put(tmp_path / 'src' / 'loose.dll')
    assert organize(client, tmp_path / 'src')['total_moved'] == 2


def test_unknown_types_stay_in_a_recursive_run_unless_asked(client, tmp_path):
    src = tmp_path / 'src'
    put(src / 'game' / 'level1.pak')
    put(src / 'game' / 'README')
    result = organize(client, src, recursive=True)
    assert result['total_moved'] == 0
    assert result['left_alone']['counts'] == {'unknown type': 2}
    assert organize(client, src, recursive=True, move_unknown=True)['total_moved'] == 2


def test_unknown_types_still_move_in_a_flat_run(client, tmp_path):
    put(tmp_path / 'src' / 'level1.pak')
    assert organize(client, tmp_path / 'src')['total_moved'] == 1


def test_preview_leaves_out_unknown_types_exactly_as_the_run_does(client, tmp_path):
    src = tmp_path / 'src'
    put(src / 'game' / 'level1.pak')
    put(src / 'game' / 'README')
    body = {'folder': str(src), 'recursive': True}
    r = client.post('/api/preview', json=body).json()
    assert r['total'] == 0 and r['left_alone']['counts'] == {'unknown type': 2}
    r = client.post('/api/preview', json={**body, 'move_unknown': True}).json()
    assert r['left_alone']['counts'] == {}
    planned = sorted(p['source'] for p in r['items'])
    moved = sorted(m[0] for m in organize(client, src, recursive=True, move_unknown=True)['moves'])
    assert planned == moved and len(moved) == 2


# --- FS-007: links ---

def make_link(link, target):
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(target), str(link))
    else:
        os.symlink(target, link, target_is_directory=True)


def test_linked_folder_is_not_entered(client, tmp_path):
    outside = put(tmp_path / 'outside' / 'keep.pdf')
    put(tmp_path / 'src' / 'a.pdf')
    make_link(tmp_path / 'src' / 'link', tmp_path / 'outside')
    result = organize(client, tmp_path / 'src', recursive=True)
    assert outside.exists()
    assert result['total_moved'] == 1
    assert result['left_alone']['counts'] == {'link': 1}


def test_link_to_parent_lists_each_file_once(client, tmp_path):
    put(tmp_path / 'src' / 'a.pdf')
    make_link(tmp_path / 'src' / 'loop', tmp_path / 'src')
    r = client.post('/api/duplicates', json={'folder': str(tmp_path / 'src'), 'recursive': True})
    assert r.json()['summary']['content_dupe_groups'] == 0
    assert r.json()['left_alone']['counts'] == {'link': 1}
    assert len(iter_files(str(tmp_path / 'src'), recursive=True)) == 1


def test_file_symlink_stays(tmp_path):
    target = put(tmp_path / 'real.pdf')
    (tmp_path / 'src').mkdir()
    try:
        os.symlink(target, tmp_path / 'src' / 'link.pdf')
    except OSError:
        pytest.skip('this account may not create symlinks')
    assert iter_files(str(tmp_path / 'src')) == []


# --- FS-025: partial, hidden and cloud files ---

def test_unfinished_downloads_stay(client, tmp_path):
    src = tmp_path / 'src'
    for n in ('movie.mkv.crdownload', 'big.zip.part', 'big.zip', 'clip.mp4.frostflow.part',
              '~$letter.docx'):
        put(src / n)
    put(src / 'done.pdf')
    result = organize(client, src)
    assert names([m[0] for m in result['moves']], src) == ['done.pdf']
    assert result['left_alone']['counts'] == {'unfinished': 5}


@pytest.mark.parametrize('recursive', [False, True])
def test_dot_names_stay(tmp_path, recursive):
    put(tmp_path / 'src' / '.env')
    put(tmp_path / 'src' / '.ssh' / 'id_rsa.txt')
    put(tmp_path / 'src' / 'a.txt')
    assert names(iter_files(str(tmp_path / 'src'), recursive), tmp_path / 'src') == ['a.txt']


@windows_only
def test_hidden_and_cloud_only_files_stay_and_are_not_read(client, tmp_path, monkeypatch):
    src = tmp_path / 'src'
    set_attributes(put(src / 'desktop.ini'), 0x26)
    set_attributes(put(src / 'cloud.pdf'), 0x1020)
    put(src / 'local.pdf')
    put(src / 'local2.pdf')  # Duplicates opens only files that share a size with another
    from core import duplicates
    read = []
    real = duplicates.os.open
    with monkeypatch.context() as patch:
        # Every open, so that a file of which only a part is read counts as read too.
        patch.setattr(duplicates.os, 'open',
                      lambda p, *a, **k: (read.append(p), real(p, *a, **k))[1])
        client.post('/api/duplicates', json={'folder': str(src)})
    assert names(read, src) == ['local.pdf', 'local2.pdf']
    result = organize(client, src)
    assert names([m[0] for m in result['moves']], src) == ['local.pdf', 'local2.pdf']
    assert result['left_alone']['counts'] == {'hidden': 1, 'cloud-only': 1}


@windows_only
def test_hidden_folder_is_skipped_but_system_flag_alone_is_not(tmp_path):
    src = tmp_path / 'src'
    put(src / 'secret' / 'a.pdf')
    put(src / 'custom icon' / 'b.pdf')
    set_attributes(src / 'secret', 0x12)
    set_attributes(src / 'custom icon', 0x14)
    assert names(iter_files(str(src), True), src) == ['custom icon/b.pdf']


@pytest.mark.parametrize('field, value', [
    ('st_file_attributes', 0x1000), ('st_file_attributes', 0x40000),
    ('st_file_attributes', 0x400000), ('st_flags', 0x40000000),
])
def test_each_cloud_flag_is_recognised(field, value):
    from core.safety import file_skip_reason
    st = SimpleNamespace(st_mode=0o100644, **{field: value})
    assert file_skip_reason('a.pdf', st, frozenset()) == 'cloud-only'


# --- FS-012: destinations ---

def test_tilde_destination_goes_home_not_to_the_working_folder(client, tmp_path, monkeypatch):
    home = tmp_path / 'home'
    monkeypatch.setenv('HOME', str(home))
    monkeypatch.setenv('USERPROFILE', str(home))
    assert save_destinations(client, obj='~/Models').status_code == 200
    put(tmp_path / 'src' / 'chair.obj')
    organize(client, tmp_path / 'src')
    assert (home / 'Models' / 'chair.obj').exists()
    assert tree(tmp_path / 'cwd') == {}


@pytest.mark.parametrize('bad', ['Models', './Models', '..', 'C:Models' if WINDOWS else 'a/b',
                                 '\\Models' if WINDOWS else 'x'])
def test_relative_destination_is_refused_and_nothing_is_saved(client, tmp_path, bad):
    before = client.get('/api/config').json()
    r = save_destinations(client, obj=bad)
    assert r.status_code == 400 and "'Obj'" in r.json()['detail']  # as the Settings tab names it
    r = client.post('/api/categories', json={'name': 'Obj', 'extensions': [], 'destination': bad})
    assert r.status_code == 400 and "'Obj'" in r.json()['detail']
    assert client.get('/api/config').json() == before
    assert not (tmp_path / 'config.json').exists()


def test_a_destination_with_a_nul_character_is_refused_everywhere(client, tmp_path):
    bad = str(tmp_path / 'Sorted') + '\0x'
    for r in (save_destinations(client, obj=bad),
              client.post('/api/categories', json={'name': 'Obj', 'extensions': [], 'destination': bad})):
        assert r.status_code == 400 and "'Obj'" in r.json()['detail']
        assert 'no path can hold' in r.json()['detail']  # the same answer on every Python
    assert not (tmp_path / 'config.json').exists()
    from core.config import load_config
    path = tmp_path / 'old.json'
    path.write_text(json.dumps({'obj': ['.obj'], 'obj_location': bad}))
    app_module._app_config = load_config(str(path))  # an old or edited file must not stop the app
    put(tmp_path / 'src' / 'chair.obj')
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(tmp_path / 'src')})
        assert r.status_code == 400 and "'Obj'" in r.json()['detail']


def test_a_destination_that_cannot_be_checked_is_refused_by_name(client, tmp_path, monkeypatch):
    """Saving looks at a destination as written and opens no link in it. A run asks the disk
    where the destination leads, and a share that does not answer stops it."""
    from core import config
    real = config.is_protected

    def no_answer(path, resolve=True):
        if resolve:  # only a check that resolves links asks the disk
            raise OSError(1326, 'The share did not answer')
        return real(path, resolve)
    monkeypatch.setattr(config, 'is_protected', no_answer)
    assert save_destinations(client, obj=str(tmp_path / 'Sorted')).status_code == 200
    chair = put(tmp_path / 'src' / 'chair.obj')
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(tmp_path / 'src')})
        assert r.status_code == 400, r.text
        assert "'Obj'" in r.json()['detail'] and 'cannot be checked' in r.json()['detail']
    assert chair.exists()
    path = tmp_path / 'old.json'
    path.write_text(json.dumps({'obj': ['.obj'], 'obj_location': str(tmp_path / 'Sorted')}))
    assert config.load_config(str(path))['obj_location'] == str(tmp_path / 'Sorted')


def test_a_destination_that_leads_into_a_system_folder_is_refused_before_a_run(
        client, tmp_path, monkeypatch):
    """Saved as written, because saving opens no link. The run resolves the destination, so
    a link into a protected folder is refused there, naming the category."""
    from core import safety
    programs = tmp_path / 'disk' / 'Programs'
    programs.mkdir(parents=True)
    real = safety.protected_roots
    monkeypatch.setattr(safety, 'protected_roots', lambda: [*real(), safety._real_key(str(programs))])
    shortcut = tmp_path / 'shortcut'
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(programs), str(shortcut))  # needs no special right
    else:
        os.symlink(programs, shortcut, target_is_directory=True)
    try:
        assert save_destinations(client, obj=str(shortcut / 'Models')).status_code == 200
        chair = put(tmp_path / 'src' / 'chair.obj')
        for endpoint in ('preview', 'organize'):
            r = client.post(f'/api/{endpoint}', json={'folder': str(tmp_path / 'src')})
            assert r.status_code == 400, r.text
            assert "'Obj' must not be in a system, program or app data folder" in r.json()['detail']
        assert chair.exists() and os.listdir(programs) == []
    finally:
        (os.rmdir if WINDOWS else os.unlink)(shortcut)  # the link only, never what it leads to


def test_blank_destination_becomes_the_default(client):
    config = save_destinations(client, fonts='', other_files=' ').json()['config']
    downloads = os.path.normpath(os.path.expanduser('~/Downloads'))
    assert os.path.normpath(config['fonts_location']) == os.path.join(downloads, 'Fonts')
    assert os.path.normpath(config['other_files_location']) == os.path.join(downloads, 'Other')


def test_old_config_is_repaired_or_refused_by_name(client, tmp_path, caplog):
    from core.config import load_config
    path = tmp_path / 'old.json'
    path.write_text(json.dumps({
        'obj': ['.obj'], 'obj_location': '~/Models', 'image': ['.jpg'], 'image_location': '',
        'music': ['.mp3'], 'music_location': 'Relative'}))
    with caplog.at_level(logging.WARNING):
        config = load_config(str(path))
    assert config['obj_location'] == os.path.normpath(os.path.expanduser('~/Models'))
    assert os.path.isabs(config['image_location'])
    # Older versions left the images in place. The log says where they go now.
    assert "'Image' was blank" in caplog.text
    app_module._app_config = config
    pdf = put(tmp_path / 'src' / 'a.pdf')
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(tmp_path / 'src')})
        assert r.status_code == 400 and "'Music'" in r.json()['detail']
    assert pdf.exists()


# --- FS-013: system folders ---

@pytest.fixture()
def program_folder(tmp_path, monkeypatch):
    """A stand-in for Program Files (or /usr) inside tmp_path."""
    folder = tmp_path / 'disk' / 'Programs'
    put(folder / 'Tool' / 'manual.pdf')
    if WINDOWS:
        monkeypatch.setenv('PROGRAMFILES', str(folder))
    else:
        from core import safety
        monkeypatch.setattr(safety, 'protected_roots', lambda: [os.path.realpath(folder)])
    return folder


def test_protected_folder_is_refused_as_source(client, program_folder):
    for folder in (program_folder, program_folder / 'Tool'):
        assert client.post('/api/scan', json={'folder': str(folder)}).status_code == 403


def test_protected_folder_is_pruned_from_a_walk(client, program_folder, tmp_path):
    put(tmp_path / 'disk' / 'a.pdf')
    result = organize(client, tmp_path / 'disk', recursive=True)
    assert result['total_moved'] == 1
    assert (program_folder / 'Tool' / 'manual.pdf').exists()
    assert result['left_alone']['counts'] == {'system': 1}


def test_protected_destination_is_refused_on_save_and_before_a_run(client, program_folder, tmp_path):
    bad = str(program_folder / 'Sorted')
    assert save_destinations(client, pdf=bad).status_code == 400
    app_module._app_config['images_location'] = bad
    pdf = put(tmp_path / 'src' / 'a.pdf')
    r = client.post('/api/organize', json={'folder': str(tmp_path / 'src')})
    assert r.status_code == 400 and pdf.exists()


def test_folders_that_hold_the_system_or_home_are_refused_without_a_walk():
    """Calls the check only. Nothing on the real disk is listed or moved."""
    root = os.path.splitdrive(os.path.realpath(os.environ.get('SYSTEMROOT', '/')))[0] + os.sep
    refused = [root, os.path.dirname(os.path.expanduser('~'))]
    if WINDOWS:
        refused += [root + n for n in ('Program Files', 'ProgramData', 'Windows')]
    else:
        refused += ['/usr', '/usr/lib', '/etc', '/var', '/opt']
    for folder in refused:
        if os.path.isdir(folder):
            with pytest.raises(app_module.HTTPException) as e:
                app_module._validate_folder(folder)
            assert e.value.status_code == 403, folder


@windows_only
def test_system_drive_is_refused_even_when_home_is_on_another_drive(tmp_path, monkeypatch):
    from core.safety import source_refusal
    (tmp_path / 'disk' / 'Win').mkdir(parents=True)
    monkeypatch.setenv('SYSTEMROOT', str(tmp_path / 'disk' / 'Win'))
    assert 'holds Windows.' in (source_refusal(str(tmp_path / 'disk')) or '')


def test_a_refusal_says_what_the_folder_holds():
    """Calls the check only. Nothing is listed."""
    from core.safety import source_refusal
    parent = os.path.dirname(os.path.expanduser('~'))
    assert 'holds your home folder.' in (source_refusal(parent) or '')


def test_temp_set_to_a_protected_folder_does_not_unlock_it(tmp_path, monkeypatch):
    from core import safety
    folder = tmp_path / 'Programs'
    (folder / 'Tool').mkdir(parents=True)
    monkeypatch.setattr(safety, 'protected_roots', lambda: [safety._real_key(str(folder))])
    monkeypatch.setattr(safety.tempfile, 'gettempdir', lambda: str(folder))
    assert safety.is_protected(str(folder / 'Tool'))


def test_folders_that_cannot_be_checked_or_listed_are_reported_and_the_walk_goes_on(tmp_path, monkeypatch):
    from core import safety, scanner
    put(tmp_path / 'src' / 'odd' / 'a.pdf')
    put(tmp_path / 'src' / 'fine' / 'b.pdf')
    real = safety.protection_check

    def check(resolve=True):
        inner = real(resolve)

        def odd_fails(path):
            if os.path.basename(path) == 'odd':
                raise OSError(1450, 'Insufficient system resources')
            return inner(path)
        return odd_fails
    monkeypatch.setattr(safety, 'protection_check', check)
    put(tmp_path / 'src' / 'locked' / 'c.pdf')
    real_scandir = os.scandir

    def scandir(path):
        if os.path.basename(path) == 'locked':
            raise PermissionError(13, 'Access is denied', path)
        return real_scandir(path)
    monkeypatch.setattr(scanner.os, 'scandir', scandir)
    found = scanner.scan_folder(str(tmp_path / 'src'), recursive=True)
    assert names(found.files, tmp_path / 'src') == ['fine/b.pdf']
    # The activity log prints the path beside the detail, so the detail is the reason alone.
    assert sorted((i['reason'], os.path.basename(i['path']), i['detail']) for i in found.left_alone) == [
        ('unreadable', 'locked', 'Access is denied'),
        ('unreadable', 'odd', 'Insufficient system resources')]


def test_home_and_temp_folders_stay_usable(tmp_path):
    from core.safety import source_refusal
    home = os.path.expanduser('~')
    assert source_refusal(home) is None
    assert source_refusal(os.path.join(home, 'Downloads')) is None
    assert source_refusal(str(tmp_path)) is None


@windows_only
def test_other_drive_root_is_allowed_but_its_system_folders_are_not():
    from core.safety import is_protected, source_refusal
    assert source_refusal('Q:\\') is None
    assert is_protected('Q:\\Program Files\\Game')
    assert not is_protected('Q:\\Programs')
    assert not is_protected('Q:\\Media\\Windows')


@windows_only
def test_temp_inside_appdata_is_exempt_but_the_rest_of_appdata_is_not(tmp_path, monkeypatch):
    from core import safety
    local = tmp_path / 'AppData' / 'Local'
    (local / 'Temp').mkdir(parents=True)
    monkeypatch.setenv('LOCALAPPDATA', str(local))
    monkeypatch.setattr(safety.tempfile, 'gettempdir', lambda: str(local / 'Temp'))
    assert not safety.is_protected(str(local / 'Temp' / 'run'))
    assert safety.is_protected(str(local / 'Discord'))
    assert safety.is_protected(str(local))


# --- X11-07: extensions ---

ODD_NAMES = ['Invoice No. 45', 'Letter to Mr. Smith', 'app.log.1', 'app.log.2',
             'Meeting 2026.12.22']


def test_dot_in_a_name_is_not_an_extension_and_undo_removes_new_folders(client, tmp_path, out):
    src = tmp_path / 'src'
    for n in ODD_NAMES + ['a.7z', 'b.webmanifest', 'c.pdf']:
        put(src / n)
    before = tree(src)
    exts = client.post('/api/scan', json={'folder': str(src)}).json()['extensions']
    assert exts == ['.7z', '.pdf', '.webmanifest']
    assert organize(client, src)['total_moved'] == 8
    assert sorted(p.name for p in (out / 'other_files').iterdir()) == ['UNKNOWN', 'WEBMANIFEST']
    assert client.post('/api/undo').json()['success'] == 8
    assert tree(src) == before
    assert not out.exists()


def test_undo_keeps_folders_it_did_not_create_or_that_are_in_use(client, tmp_path, out):
    (out / 'images').mkdir(parents=True)
    put(tmp_path / 'src' / 'a.pdf')
    put(tmp_path / 'src' / 'b.jpg')
    organize(client, tmp_path / 'src')
    put(out / 'documents' / 'mine.txt')
    client.post('/api/undo')
    assert tree(out) == {'images': None, 'documents': None, 'documents/mine.txt': b'x'}


def test_a_finished_run_keeps_a_folder_the_user_emptied(client, tmp_path, out):
    put(tmp_path / 'src' / 'a.pdf')
    put(tmp_path / 'src' / 'b.jpg')
    organize(client, tmp_path / 'src')
    (out / 'images' / 'b.jpg').rename(tmp_path / 'b.jpg')
    client.get('/api/undo')  # the app asks this on every start and after every run
    assert (out / 'images').is_dir()


@pytest.mark.parametrize('out_existed', [False, True])
def test_undo_keeps_folders_that_a_new_link_above_them_leads_to(client, tmp_path, out, out_existed):
    if out_existed:
        out.mkdir()
    put(tmp_path / 'src' / 'a.pdf')
    put(tmp_path / 'src' / 'b.jpg')
    organize(client, tmp_path / 'src')
    # The user moves the sorted files away and puts a link where 'out' was. Behind it are
    # folders of their own with the same names. One of them is empty.
    other = tmp_path / 'other'
    (other / 'documents').mkdir(parents=True)
    (other / 'images').mkdir()
    os.rename(out / 'documents' / 'a.pdf', other / 'documents' / 'a.pdf')
    os.rename(out / 'images' / 'b.jpg', tmp_path / 'b.jpg')
    for folder in (out / 'documents', out / 'images', out):
        folder.rmdir()
    make_link(out, other)
    r = client.post('/api/undo').json()
    assert (r['success'], r['failed']) == (1, 1)
    assert (tmp_path / 'src' / 'a.pdf').exists()
    assert (other / 'documents').is_dir() and (other / 'images').is_dir()
    assert os.path.lexists(out)


def test_a_numeric_extension_listed_in_a_category_is_sorted_there(client, tmp_path, out):
    app_module._app_config['backup'] = ['.001']
    app_module._app_config['backup_location'] = str(out / 'backup')
    put(tmp_path / 'src' / 'backup.001')
    for recursive in (False, True):
        result = organize(client, tmp_path / 'src', recursive=recursive, dry_run=True)
        assert [e['new_path'] for e in result['log_data']] == [str(out / 'backup' / 'backup.001')]


def _sorting(out):
    return ({'documents': ['.pdf'], 'documents_location': str(out / 'documents'),
             'image': ['.jpg'], 'image_location': str(out / 'image'),
             'other_files': [], 'other_files_location': str(out / 'other')},
            ['documents', 'image', 'other_files'])


RUN = """
import os, sys
sys.path.insert(0, {backend!r})
from core import organizer
src, out, runs, crash = sys.argv[1:]
if crash == 'yes':
    organizer.safe_move = lambda *a, **kw: os._exit(9)  # the folders exist, nothing has moved
d = lambda name: os.path.join(out, name)
cfg = {{'documents': ['.pdf'], 'documents_location': d('documents'), 'image': ['.jpg'],
        'image_location': d('image'), 'other_files': [], 'other_files_location': d('other')}}
files = [os.path.join(src, n) for n in sorted(os.listdir(src))]
organizer.organize_files(files, cfg, ['documents', 'image', 'other_files'], journal_dir=runs)
"""


def _run_in_another_process(tmp_path, crash):
    src, out, runs = tmp_path / 'src', tmp_path / 'out', tmp_path / 'runs'
    put(src / 'a.pdf', 'a')
    put(src / 'b.jpg', 'b')
    p = subprocess.run([sys.executable, '-c', RUN.format(backend=BACKEND),
                        str(src), str(out), str(runs), 'yes' if crash else 'no'])
    assert p.returncode == (9 if crash else 0)
    return src, out, runs


def test_undo_after_a_restart_removes_the_folders_the_run_made(tmp_path):
    src, out, runs = _run_in_another_process(tmp_path, crash=False)
    [run] = journal.load_all(str(runs))
    assert run.made_dirs() == [str(out), str(out / 'documents'), str(out / 'image')]
    assert undo_run(run)['success'] == 2
    assert tree(src) == {'a.pdf': b'a', 'b.jpg': b'b'}
    assert not out.exists()


def test_a_run_that_stopped_before_its_first_move_leaves_no_empty_folders(tmp_path):
    src, out, runs = _run_in_another_process(tmp_path, crash=True)
    assert (out / 'documents').is_dir()
    [run] = journal.load_all(str(runs))  # what the app does on its next start
    assert run.undoable() == []
    assert not out.exists()
    assert journal.load_all(str(runs)) == []
    assert tree(src) == {'a.pdf': b'a', 'b.jpg': b'b'}


def test_new_folders_are_written_down_before_they_are_made(tmp_path, monkeypatch):
    out, runs = tmp_path / 'out', tmp_path / 'runs'
    put(tmp_path / 'src' / 'a.pdf')
    written = []
    real = os.makedirs

    def makedirs(path, *args, **kwargs):
        lines = [json.loads(line) for f in runs.glob('*.jsonl')
                 for line in f.read_text().splitlines() if line.strip()]
        written.append([line['made'] for line in lines if 'made' in line])
        real(path, *args, **kwargs)
    monkeypatch.setattr(os, 'makedirs', makedirs)
    config, categories = _sorting(out)
    organize_files([str(tmp_path / 'src' / 'a.pdf')], config, categories, journal_dir=str(runs))
    assert written[-1] == [[str(out), str(out / 'documents')]]


def test_undo_without_a_journal_removes_the_folders_it_is_given(tmp_path):
    out = tmp_path / 'out'
    put(tmp_path / 'src' / 'a.pdf')
    (out / 'image').mkdir(parents=True)
    config, categories = _sorting(out)
    result = organize_files([str(tmp_path / 'src' / 'a.pdf')], config, categories)
    assert result['created_dirs'] == [str(out / 'documents')]
    assert undo_moves(result['moves'], result['created_dirs'])['success'] == 1
    assert tree(out) == {'image': None}


def test_a_damaged_journal_line_never_points_rmdir_elsewhere(tmp_path):
    run = journal.Run()
    made = str(tmp_path / 'made')
    run.items = {0: {'s': 'moved', 'src': 'a', 'dst': 'b', 'made': 'made'},
                 1: {'s': 'moved', 'src': 'a', 'dst': 'b', 'made': ['made', 7, made, made]},
                 2: {'s': 'moved', 'src': 'a', 'dst': 'b', 'made': [made], 'real': [made, made]}}
    assert run.made_dirs() == [made]
    assert run.made_at() == {}  # no trusted record of where it led, so it is never removed


def test_a_listed_or_typed_numeric_extension_still_counts(tmp_path):
    from core.filters import apply_filters
    from core.scanner import file_ext
    f = str(put(tmp_path / 'backup.001'))
    assert file_ext(f) == ''
    assert file_ext(f, {'.001'}) == '.001'
    assert apply_filters([f], ext_blacklist=['001']) == []
    assert apply_filters([f], ext_whitelist=['.001']) == [f]


# --- Reporting ---

def test_left_alone_list_is_capped_and_keeps_folders(client, tmp_path):
    for i in range(210):
        put(tmp_path / 'src' / f'{i:03}.part')
    put(tmp_path / 'src' / 'zz' / 'package.json')
    r = client.post('/api/scan', json={'folder': str(tmp_path / 'src'), 'recursive': True}).json()
    assert r['left_alone']['total'] == 211
    assert len(r['left_alone']['items']) == 200
    assert r['left_alone']['items'][0]['reason'] == 'project'


def test_kept_projects_come_before_hidden_folders_in_the_list(client, tmp_path):
    src = tmp_path / 'src'
    for i in range(25):
        put(src / f'.tool{i:02}' / 'x.txt')  # the walk meets these first
    put(src / 'code' / 'app' / 'package.json')
    r = client.post('/api/scan', json={'folder': str(src), 'recursive': True}).json()
    reasons = [i['reason'] for i in r['left_alone']['items']]
    assert reasons[0] == 'project' and reasons.count('hidden') == 25


def test_scan_reads_the_files_without_holding_the_settings_lock(client, tmp_path, monkeypatch):
    from core import scanner
    put(tmp_path / 'src' / 'a.pdf')
    held = []
    for name in ('scan_extensions', 'compute_scan_stats'):
        def spy(*args, _real=getattr(scanner, name)):
            held.append(app_module._state_lock.locked())
            return _real(*args)
        monkeypatch.setattr(scanner, name, spy)
    assert client.post('/api/scan', json={'folder': str(tmp_path / 'src')}).status_code == 200
    assert held == [False, False]


# --- Review additions ---

def test_media_libraries_and_git_folder_stay_whole(client, tmp_path):
    src = tmp_path / 'src'
    for n in ('Lib.imovielibrary/ev/clip.mov', 'Song.logicx/take.wav', 'Doc.pages/preview.jpg'):
        put(src / n)
    put(src / 'repo' / '.git' / 'HEAD')
    assert organize(client, src, recursive=True)['total_moved'] == 0
    assert organize(client, src / 'repo' / '.git')['total_moved'] == 0


def test_download_fragments_stay(client, tmp_path):
    put(tmp_path / 'src' / 'clip.mp4.part-Frag12')
    assert organize(client, tmp_path / 'src')['left_alone']['counts'] == {'unfinished': 1}


@windows_only
def test_long_path_prefix_does_not_bypass_the_check():
    """Calls the check only. Nothing is listed."""
    from core.safety import source_refusal
    windows = os.path.realpath(os.environ.get('SYSTEMROOT', r'C:\Windows'))
    home = os.path.realpath(os.path.expanduser('~'))
    for path in (windows, os.path.dirname(windows), os.path.dirname(home), home + '\\AppData\\x',
                 home + '\\x\\..\\AppData\\y'):  # Python 3.10 leaves '..' alone after the prefix
        assert source_refusal('\\\\?\\' + path) is not None, path


@windows_only
def test_long_form_of_a_share_does_not_hide_the_system_folders(monkeypatch):
    """Path logic only: realpath is replaced, so nothing on the disk or the network is opened."""
    from core import safety
    from core.config import normalize_destination
    monkeypatch.setattr(os.path, 'realpath', os.path.normpath)
    for path in (r'\\localhost\C$\Windows\System32', r'\\?\UNC\localhost\C$\Windows\System32',
                 '//?/UNC/localhost/C$/Program Files', r'\\.\unc\localhost\C$\ProgramData\x',
                 r'\\?\UNC\localhost\C$\x\..\Windows'):
        assert safety.is_protected(path), path
    assert normalize_destination(r'\\?\UNC\localhost\C$\Windows\Sorted', 'music')[1] is not None
    assert not safety.is_protected(r'\\?\UNC\localhost\C$\Media')


def test_failed_run_leaves_no_empty_folders(client, tmp_path, out, monkeypatch):
    from core import organizer

    def refuse(*_):
        raise OSError('in use')
    monkeypatch.setattr(organizer, 'safe_move', refuse)
    put(tmp_path / 'src' / 'a.pdf')
    result = organize(client, tmp_path / 'src')
    assert len(result['errors']) == 1 and result['created_dirs'] == []
    assert not out.exists()


@windows_only
def test_undo_does_not_remove_a_junction_the_user_put_in_place(client, tmp_path, out):
    put(tmp_path / 'src' / 'a.pdf')
    organize(client, tmp_path / 'src')
    os.rename(out / 'documents', tmp_path / 'moved')
    put(tmp_path / 'moved' / 'mine.txt')
    make_link(out / 'documents', tmp_path / 'moved')
    assert client.post('/api/undo').json()['success'] == 1
    assert (out / 'documents' / 'mine.txt').exists()


def test_macos_cloud_folders_are_allowed_but_the_rest_of_library_is_not(monkeypatch):
    """Path logic only, with a stand-in for macOS."""
    import posixpath
    from core import safety
    path = SimpleNamespace(
        normcase=posixpath.normcase, normpath=posixpath.normpath, join=posixpath.join,
        realpath=posixpath.normpath, abspath=posixpath.normpath,
        expanduser=lambda p: p.replace('~', '/Users/u', 1) if p.startswith('~') else p)
    monkeypatch.setattr(safety, 'os', SimpleNamespace(name='posix', sep='/', path=path, environ={}))
    monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform='darwin'))
    monkeypatch.setattr(safety, 'tempfile', SimpleNamespace(gettempdir=lambda: '/var/folders/a/T'))
    library = '/Users/u/Library'
    assert safety.source_refusal(library + '/Mobile Documents/com~apple~CloudDocs/Work') is None
    assert safety.source_refusal(library + '/CloudStorage/OneDrive-Personal') is None
    for bad in (library, library + '/Mail', library + '/Mobile Documents'):
        assert safety.source_refusal(bad) is not None
