"""Every row of a plan, every item the scan leaves alone and every error reply carries a code
that never changes, beside the sentence people read. Scripts and the UI group by the code, so
rewording a sentence breaks nothing. The backend has one version: the one in package.json.

Everything happens under tmp_path. No test here may use the real Downloads folder.
"""
import ast
import contextlib
import errno
import json
import os
import re
import stat
import threading
from types import SimpleNamespace

import pytest
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException as StarletteHTTPException

import main as app_module
from core import journal, organizer, safety, scanner
from core.config import get_categories
from tests.client import api_client

WINDOWS = os.name == 'nt'
windows_only = pytest.mark.skipif(not WINDOWS, reason="Windows file attributes and names")
BACKEND = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REPO = os.path.dirname(BACKEND)
LONG = '\\\\?\\'  # Win32 takes a path with this prefix literally

# Every code an error reply can carry, and the causes of a failed write.
ERROR_CODES = {
    'no_folder', 'folder_missing', 'not_a_folder', 'reserved_name', 'protected_folder',
    'bad_destination', 'bad_category_name', 'unknown_category', 'catch_all_category',
    'plan_with_dry_run',
    'wrong_host', 'wrong_origin', 'wrong_token', 'busy', 'stopped',
    'plan_out_of_date', 'categories_changed', 'run_missing', 'unknown_items', 'journal_write_failed',
    'nothing_to_export', 'export_folder_missing', 'export_file_type', 'export_failed',
    'settings_not_saved', 'invalid_request', 'not_found', 'method_not_allowed', 'internal_error', 'http_error',
}
WRITE_CAUSES = {'no_space', 'no_permission', 'other'}


@pytest.fixture()
def app(tmp_path, monkeypatch):
    """An app whose destinations all sit in tmp_path, a source folder and a client."""
    out = tmp_path / 'out'
    for name, value in {
        '_config_path': str(tmp_path / 'config.json'),
        '_recent_path': str(tmp_path / 'recent.json'),
        '_app_config': {
            'documents': ['.pdf', '.txt'], 'documents_location': str(out / 'docs'),
            'image': ['.jpg'], 'image_location': str(out / 'image'),
            'other_files': [], 'other_files_location': str(out / 'other'),
        },
        '_recent_folders': [],
        '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    cwd = tmp_path / 'cwd'  # anything written beside the working folder stays in tmp_path
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    src = tmp_path / 'src'
    src.mkdir()
    return src, out, api_client()


def put(root, files):
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)


def make_plan(client, src, **extra):
    r = client.post('/api/preview', json={'folder': str(src), 'recursive': True, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def approve(client, plan):
    return client.post('/api/organize', json={'plan_id': plan['plan_id']})


def below(path, root):
    return os.path.relpath(path, root).replace('\\', '/')


def codes(rows, root):
    """Each row's path below root, and its code."""
    return {below(r['source'], root): r['code'] for r in rows}


def refused(r, status, code):
    """The reply is an error with this status and code. Returns its body."""
    assert r.status_code == status, r.text
    body = r.json()
    assert body['code'] == code, body
    return body


def make_folder_link(link, target):
    if WINDOWS:
        import _winapi
        _winapi.CreateJunction(str(target), str(link))  # needs no special right
    else:
        os.symlink(target, link, target_is_directory=True)


def remove_link(link):
    """Remove a link made by make_folder_link, never what it leads to. Judged here, not by the
    code under test, so the link goes even when that code is wrong."""
    try:
        st = os.lstat(link)
    except FileNotFoundError:
        return
    if stat.S_ISLNK(st.st_mode) or getattr(st, 'st_reparse_tag', 0):
        (os.rmdir if WINDOWS else os.unlink)(link)


def protect(monkeypatch, folder):
    """Make folder a stand-in for Program Files, or /usr."""
    if WINDOWS:
        monkeypatch.setenv('PROGRAMFILES', str(folder))
    else:
        monkeypatch.setattr(safety, 'protected_roots', lambda: [safety._real_key(str(folder))])


def mark_cloud_only(monkeypatch, path):
    """As OneDrive marks a file whose content is only in the cloud."""
    if WINDOWS:
        import ctypes
        assert ctypes.windll.kernel32.SetFileAttributesW(str(path), 0x1020)  # OFFLINE, ARCHIVE
    else:
        real = safety.file_skip_reason
        monkeypatch.setattr(safety, 'file_skip_reason', lambda name, st, siblings: (
            'cloud-only' if name == path.name else real(name, st, siblings)))


class _Refuses:
    """The os module as one module sees it, where one call on one path is refused."""

    def __init__(self, call, path):
        # Not named path: os.path must still reach the real one.
        self._call, self._refused = call, os.path.normcase(str(path))

    def __getattr__(self, name):
        real = getattr(os, name)
        if name != self._call:
            return real

        def refuse(path, *args, **kwargs):
            if os.path.normcase(os.fspath(path)) == self._refused:
                raise PermissionError(errno.EACCES, 'Access is denied', os.fspath(path))
            return real(path, *args, **kwargs)
        return refuse


def source_tree(*parts):
    with open(os.path.join(BACKEND, *parts), encoding='utf-8') as f:
        return ast.parse(f.read())


# --- Rows of the plan and what the scan leaves alone ---

def test_each_row_of_a_plan_has_a_code_beside_its_sentence(app, tmp_path, monkeypatch):
    src, out, client = app
    app_module._app_config['documents_location'] = str(src / 'PDF')
    put(src, {
        'a.pdf': '1', 'PDF/anything.pdf': 'kept', 'same.pdf': 'kept',
        'proj/package.json': '{}', 'proj/b.pdf': '2', 'Tool.app/c.pdf': '3',
        '.env': '4', '.cache/d.pdf': '5', 'x.zip.part': '6', 'game/level1.pak': '7',
        'Programs/Tool/manual.pdf': '8', 'cloud.pdf': '9',
    })
    protect(monkeypatch, src / 'Programs')
    mark_cloud_only(monkeypatch, src / 'cloud.pdf')
    put(tmp_path / 'elsewhere', {'e.pdf': 'theirs'})
    make_folder_link(src / 'shortcut', tmp_path / 'elsewhere')
    try:
        plan = make_plan(client, src, dup_strategy='Skip duplicates')
        r = client.post('/api/organize', json={
            'folder': str(src), 'recursive': True, 'dup_strategy': 'Skip duplicates',
            'dry_run': True})
        assert r.status_code == 200, r.text
        dry = r.json()
    finally:
        remove_link(src / 'shortcut')

    expected = {
        'same.pdf': 'identical', 'PDF/anything.pdf': 'in_place', 'proj': 'project',
        'Tool.app': 'app', '.env': 'hidden', '.cache': 'hidden', 'x.zip.part': 'unfinished',
        'game/level1.pak': 'no_rule', 'Programs': 'protected', 'shortcut': 'shortcut',
        'cloud.pdf': 'cloud_only',
    }
    assert [below(i['source'], src) for i in plan['items']] == ['a.pdf']
    assert codes(plan['skipped'], src) == expected
    assert codes(dry['skipped'], src) == expected
    # The sentences and the other fields are as they were.
    assert {below(s['source'], src): (s['reason'], s['match']) for s in plan['skipped']} == {
        'same.pdf': ('Identical copy', str(src / 'PDF' / 'anything.pdf')),
        'PDF/anything.pdf': ('Already in the right folder', None),
        'proj': ('Project folder, kept whole (package.json)', None),
        'Tool.app': ('App folder, kept whole (package or bundle)', None),
        '.env': ('Hidden', None), '.cache': ('Hidden', None),
        'x.zip.part': ('Unfinished download', None),
        'game/level1.pak': ('Type in no category', None),
        'Programs': ('System, program or app data folder', None),
        'shortcut': ('Link', None), 'cloud.pdf': ('Cloud-only file', None),
    }
    assert all(list(s) == ['source', 'reason', 'match', 'code'] for s in plan['skipped'])

    # The summary keeps counting by reason, and each item it lists has the row's code.
    left = plan['left_alone']
    assert left['counts'] == {'project': 1, 'app': 1, 'hidden': 2, 'unfinished': 1,
                              'unknown type': 1, 'system': 1, 'link': 1, 'cloud-only': 1}
    assert {below(i['path'], src): i['code'] for i in left['items']} == {
        k: v for k, v in expected.items() if v not in ('identical', 'in_place')}

    result = approve(client, plan).json()
    assert result['total_moved'] == 1
    assert (result['skipped'], result['left_alone']) == (plan['skipped'], plan['left_alone'])


def test_rows_the_plan_adds_itself_have_codes(app, monkeypatch):
    """A file the plan cannot place stays, and its row says why with a code."""
    src, out, client = app
    config = app_module._app_config
    # Saved destinations are checked before any plan, so a blank one never reaches a row. The
    # plan still guards against one, as it does against any setting it was not given.
    config['notes'], config['notes_location'] = ['.md'], ''
    for module in (organizer, app_module):
        monkeypatch.setattr(module, 'check_destinations', lambda config, folder='': None)
    put(out, {'image': 'a file where the folder should be'})
    put(src, {'a.pdf': '1', 'b.txt': '2', 'c.pdf': '3', 'd.jpg': '4', 'e.md': '5'})
    real_type = organizer.two_part_type  # the planner's own look at how the file matched

    def odd(path, match):
        if path.endswith('b.txt'):
            raise TypeError('something odd')
        return real_type(path, match)
    monkeypatch.setattr(organizer, 'two_part_type', odd)
    monkeypatch.setattr(organizer, 'os', _Refuses('lstat', src / 'c.pdf'))

    plan = make_plan(client, src)

    assert [below(i['source'], src) for i in plan['items']] == ['a.pdf']
    rows = {below(s['source'], src): (s['code'], s['reason']) for s in plan['skipped']}
    assert rows.pop('d.jpg')[0] == 'destination_unusable'
    assert rows == {
        'b.txt': ('not_planned', 'Could not be planned: something odd'),
        'c.pdf': ('unreadable', 'Cannot be read: Access is denied'),
        'e.md': ('no_destination', "Category 'notes' has no destination folder"),
    }
    dry = client.post('/api/organize', json={'folder': str(src), 'dry_run': True}).json()
    assert codes(dry['skipped'], src) == codes(plan['skipped'], src)
    result = approve(client, plan).json()
    assert result['total_moved'] == 1 and result['skipped'] == plan['skipped']


def test_a_scratch_copy_found_without_a_scan_has_its_code(app):
    """organize_files and build_plan can be called without a scan, which would leave a scratch
    copy alone as hidden. The plan itself never moves one."""
    src, out, client = app
    put(src, {'.frostsweep-a.pdf.part': 'half'})
    config = app_module._app_config
    result = organizer.organize_files([str(src / '.frostsweep-a.pdf.part')], config,
                                      get_categories(config), dry_run=True)
    assert [(s['reason'], s['code']) for s in result['skipped']] == [
        ('A scratch copy of FrostSweep', 'scratch_copy')]


def test_rows_found_during_the_run_have_codes(app):
    src, out, client = app
    put(src, {'ok.pdf': '1', 'edited.pdf': '1', 'gone.pdf': '1', 'taken.pdf': '1'})
    plan = make_plan(client, src)
    (src / 'edited.pdf').write_text('2')  # same size, newer date
    os.utime(src / 'edited.pdf', (2_000_000_000, 2_000_000_000))
    (src / 'gone.pdf').unlink()
    put(out, {'docs/taken.pdf': 'someone else'})

    result = approve(client, plan).json()

    assert result['total_moved'] == 1
    assert {below(s['source'], src): (s['code'], s['reason'], s['match'])
            for s in result['skipped']} == {
        'edited.pdf': ('changed', 'Changed after the plan was made', None),
        'gone.pdf': ('gone', 'No longer there', None),
        'taken.pdf': ('name_taken', 'Its new name was taken after the plan was made',
                      str(out / 'docs' / 'taken.pdf')),
    }


@pytest.mark.parametrize('when', ['planning', 'waiting'])
def test_a_folder_being_sorted_that_was_replaced_gives_rows_with_its_code(
        app, tmp_path, monkeypatch, when):
    """Another folder now stands where the scan listed the one being sorted: after the scan,
    or while the plan waited on screen. No file below it is looked at, and each has a row."""
    src, out, client = app
    put(src, {'a.pdf': '1', 'b.jpg': '2'})

    def replace():
        os.rename(src, tmp_path / 'moved-away')
        src.mkdir()
    if when == 'planning':
        real = app_module.build_plan

        def replace_then_plan(*args, **kwargs):
            replace()
            return real(*args, **kwargs)
        monkeypatch.setattr(app_module, 'build_plan', replace_then_plan)
        result = make_plan(client, src)
    else:
        plan = make_plan(client, src)
        replace()
        result = approve(client, plan).json()
        assert result['total_moved'] == 0

    assert sorted((os.path.basename(s['source']), s['code'], s['reason'])
                  for s in result['skipped']) == [
        ('a.pdf', 'folder_replaced', 'The folder being sorted was replaced'),
        ('b.jpg', 'folder_replaced', 'The folder being sorted was replaced')]
    assert sorted(os.listdir(tmp_path / 'moved-away')) == ['a.pdf', 'b.jpg']


@pytest.mark.parametrize('when', ['planning', 'waiting'])
def test_a_folder_swapped_for_a_link_gives_rows_with_its_code(app, tmp_path, monkeypatch, when):
    src, out, client = app
    put(src, {'sub/a.pdf': '1'})

    def swap():
        os.rename(src / 'sub', tmp_path / 'moved-away')
        make_folder_link(src / 'sub', tmp_path / 'moved-away')
    try:
        if when == 'planning':
            real = app_module.build_plan

            def swap_then_plan(*args, **kwargs):
                swap()
                return real(*args, **kwargs)
            monkeypatch.setattr(app_module, 'build_plan', swap_then_plan)
            result = make_plan(client, src)
        else:
            plan = make_plan(client, src)
            swap()
            result = approve(client, plan).json()
    finally:
        remove_link(src / 'sub')
    assert [(os.path.basename(s['source']), s['code'], s['reason']) for s in result['skipped']] == [
        ('a.pdf', 'link_on_the_way', 'A folder on its way is now a link')]
    assert (tmp_path / 'moved-away' / 'a.pdf').read_text() == '1'


def test_a_folder_that_cannot_be_read_has_its_code(app, monkeypatch):
    src, out, client = app
    put(src, {'a.pdf': '1', 'locked/b.pdf': '2'})
    monkeypatch.setattr(scanner, 'os', _Refuses('scandir', src / 'locked'))
    plan = make_plan(client, src)
    assert [(below(s['source'], src), s['code']) for s in plan['skipped']] == [
        ('locked', 'unreadable')]
    assert plan['left_alone']['counts'] == {'unreadable': 1}


def test_scan_and_duplicates_list_codes_too(app):
    src, out, client = app
    put(src, {'a.pdf': '1', '.env': '2', 'proj/package.json': '{}'})
    for endpoint in ('scan', 'duplicates'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(src), 'recursive': True})
        assert r.status_code == 200, r.text
        left = r.json()['left_alone']
        assert left['counts'] == {'project': 1, 'hidden': 1}
        assert {below(i['path'], src): i['code'] for i in left['items']} == {
            'proj': 'project', '.env': 'hidden'}


@windows_only
def test_a_file_windows_marks_as_a_system_file_has_its_own_code(app):
    """desktop.ini comes hidden and marked as a system file. It still counts as hidden."""
    import ctypes
    src, out, client = app
    put(src, {'desktop.ini': '[x]', 'a.pdf': '1', 'b.pdf': '2'})
    assert ctypes.windll.kernel32.SetFileAttributesW(str(src / 'desktop.ini'), 0x26)
    assert ctypes.windll.kernel32.SetFileAttributesW(str(src / 'b.pdf'), 0x22)  # hidden only
    plan = make_plan(client, src)
    assert {below(s['source'], src): (s['code'], s['reason']) for s in plan['skipped']} == {
        'desktop.ini': ('system', 'Hidden'), 'b.pdf': ('hidden', 'Hidden')}
    assert plan['left_alone']['counts'] == {'hidden': 2}


def test_the_system_mark_is_read_from_the_windows_attributes():
    assert safety.is_system_file(SimpleNamespace(st_file_attributes=0x26))
    assert not safety.is_system_file(SimpleNamespace(st_file_attributes=0x22))
    assert not safety.is_system_file(SimpleNamespace())  # macOS and Linux have no such mark


@windows_only
def test_a_name_windows_reads_as_another_has_its_code(app):
    """From the scan, and in a plan made without one. The neighbour is planned as usual."""
    src, out, client = app
    put(src, {'invoice.pdf': 'plain'})
    odd = str(src / 'invoice.pdf.')
    with open(LONG + odd, 'w') as f:
        f.write('odd')
    try:
        plan = make_plan(client, src)
        config = app_module._app_config
        direct = organizer.build_plan([odd], config, get_categories(config))
        assert read_odd(odd) == 'odd'
    finally:
        os.remove(LONG + odd)
    assert [os.path.basename(i['source']) for i in plan['items']] == ['invoice.pdf']
    assert [(os.path.basename(s['source']), s['code'], s['reason']) for s in plan['skipped']] == [
        ('invoice.pdf.', 'reserved_name', 'Name Windows cannot use')]
    assert [(s.source, s.code) for s in direct.skipped] == [(odd, 'reserved_name')]


def read_odd(path):
    with open(LONG + path) as f:
        return f.read()


def test_a_list_made_without_the_scan_still_gives_each_row_a_code():
    rows = organizer.left_alone_rows([
        {'path': 'a', 'reason': 'hidden', 'kind': 'file', 'detail': ''},
        {'path': 'b', 'reason': 'kept with its family', 'kind': 'file', 'detail': ''},
    ])
    assert [(r.reason, r.code) for r in rows] == [
        ('Hidden', 'hidden'), ('kept with its family', 'left_alone')]


def test_no_row_of_a_plan_is_made_without_a_code():
    """code is required, and every place in organizer.py that makes a row gives one."""
    with pytest.raises(TypeError):
        organizer.PlanSkip('a.pdf', 'Hidden')
    made = [n for n in ast.walk(source_tree('core', 'organizer.py'))
            if isinstance(n, ast.Call) and getattr(n.func, 'id', None) == 'PlanSkip']
    assert len(made) >= 10
    assert [ast.unparse(n) for n in made if not any(k.arg == 'code' for k in n.keywords)] == []


def test_every_reason_the_scan_can_give_has_its_own_code():
    """A reason with no code of its own would get the general 'left_alone'. Each reason written
    in the backend has its own code, and its own sentence in the plan."""
    reasons = set()
    files = [('main.py',)] + [('core', n) for n in os.listdir(os.path.join(BACKEND, 'core'))
                              if n.endswith('.py')]
    for parts in files:
        for node in ast.walk(source_tree(*parts)):
            if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
                    and node.func.attr == 'skip' and len(node.args) > 1
                    and isinstance(node.args[1], ast.Constant)):
                reasons.add(node.args[1].value)
    [check] = [n for n in ast.walk(source_tree('core', 'safety.py'))
               if isinstance(n, ast.FunctionDef) and n.name == 'file_skip_reason']
    reasons |= {n.value.value for n in ast.walk(check) if isinstance(n, ast.Return)
                and isinstance(n.value, ast.Constant) and n.value.value}
    assert reasons == set(scanner.REASON_CODES) == set(organizer._LEFT_ALONE)
    assert len(set(scanner.REASON_CODES.values())) == len(scanner.REASON_CODES)


# --- Error replies ---

@pytest.mark.parametrize('endpoint', ['scan', 'preview', 'organize', 'duplicates'])
def test_a_folder_that_cannot_be_sorted_is_refused_with_its_code(app, tmp_path, endpoint):
    src, out, client = app
    put(tmp_path, {'a.pdf': '1'})
    for folder, code in (('', 'no_folder'), ('   ', 'no_folder'),
                         (str(tmp_path / 'gone'), 'folder_missing'),
                         (str(tmp_path / 'gone' / 'deeper'), 'folder_missing'),
                         (str(tmp_path / 'a.pdf'), 'not_a_folder')):
        body = refused(client.post(f'/api/{endpoint}', json={'folder': folder}), 400, code)
        said = 'Choose a folder' if code == 'no_folder' else 'Invalid folder path'
        assert body['detail'] == said
    assert (tmp_path / 'a.pdf').read_text() == '1'


def test_a_link_to_a_folder_that_is_gone_is_a_missing_folder(app, tmp_path):
    src, out, client = app
    (tmp_path / 'gone').mkdir()
    make_folder_link(tmp_path / 'link', tmp_path / 'gone')
    (tmp_path / 'gone').rmdir()
    try:
        r = client.post('/api/scan', json={'folder': str(tmp_path / 'link')})
        refused(r, 400, 'folder_missing')
    finally:
        remove_link(tmp_path / 'link')


def test_a_folder_frostsweep_does_not_sort_is_refused_with_its_code(app, tmp_path, monkeypatch):
    src, out, client = app
    programs = tmp_path / 'disk' / 'Programs'
    put(programs, {'Tool/manual.pdf': 'x'})
    protect(monkeypatch, programs)
    for folder in (programs, programs / 'Tool'):
        for endpoint in ('scan', 'preview', 'organize', 'duplicates'):
            r = client.post(f'/api/{endpoint}', json={'folder': str(folder)})
            body = refused(r, 403, 'protected_folder')
            assert 'system, program or app data folder' in body['detail']
    # A folder that holds the home folder is refused the same way, before anything is listed.
    holder = os.path.dirname(os.path.expanduser('~'))
    r = client.post('/api/scan', json={'folder': holder})
    assert 'holds your home folder' in refused(r, 403, 'protected_folder')['detail']
    assert (programs / 'Tool' / 'manual.pdf').read_text() == 'x'


def test_a_folder_name_windows_reads_as_another_is_refused_with_its_code(
        app, tmp_path, monkeypatch):
    """Only the name is looked at, so no such folder is made."""
    src, out, client = app
    if not WINDOWS:
        monkeypatch.setattr(safety, 'sys', SimpleNamespace(platform='win32'))  # Windows' rule
    r = client.post('/api/scan', json={'folder': str(tmp_path / 'photos.')})
    assert refused(r, 400, 'reserved_name')['detail'] == (
        "Windows reads this folder's name as another name. Rename it first.")


@pytest.fixture()
def held(app, monkeypatch):
    """The job slot, held by another run until the test ends."""
    monkeypatch.setattr(app_module, 'JOB_WAIT_SECONDS', 0.1)
    taken, release = threading.Event(), threading.Event()

    def hold():
        with journal.job_lock(app_module._runs_dir()):
            taken.set()
            release.wait(10)
    t = threading.Thread(target=hold)
    t.start()
    taken.wait(10)
    yield
    release.set()
    t.join()


@pytest.mark.parametrize('job', ['run', 'undo', 'export'])
def test_a_job_while_another_runs_is_told_busy(app, held, job):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    if job == 'run':
        r = approve(client, make_plan(client, src))
    elif job == 'undo':
        r = client.post('/api/undo')
    else:
        r = client.post('/api/export-log', json={'save_path': str(src / 'log.csv')})
    assert refused(r, 409, 'busy')['detail'] == (
        'FrostSweep is already moving files. Try again when it has finished.')
    assert (src / 'a.pdf').read_text() == '1'


def test_an_old_plan_is_refused_as_out_of_date(app):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    old, new = make_plan(client, src), make_plan(client, src)
    body = refused(approve(client, old), 409, 'plan_out_of_date')
    assert body['detail'] == 'This plan is out of date. Review a new plan.'
    assert approve(client, new).status_code == 200
    refused(approve(client, new), 409, 'plan_out_of_date')  # a plan runs once


def test_a_plan_with_a_dry_run_is_refused_with_its_code(app):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    plan = make_plan(client, src)
    r = client.post('/api/organize', json={'plan_id': plan['plan_id'], 'dry_run': True})
    refused(r, 400, 'plan_with_dry_run')
    assert (src / 'a.pdf').exists()


def test_a_plan_made_while_the_categories_change_is_refused_with_its_code(app, monkeypatch):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    real = app_module.build_plan

    def change_the_categories_meanwhile(*args, **kwargs):
        assert client.delete('/api/categories/image').status_code == 200
        return real(*args, **kwargs)
    monkeypatch.setattr(app_module, 'build_plan', change_the_categories_meanwhile)
    r = client.post('/api/preview', json={'folder': str(src)})
    assert refused(r, 409, 'categories_changed')['detail'] == (
        'The categories changed while the plan was being made. Review a new plan.')


def test_undo_of_a_run_puts_back_that_run_and_no_other(app):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    assert approve(client, make_plan(client, src)).json()['total_moved'] == 1
    first = client.get('/api/undo').json()['run']['id']
    put(src, {'b.pdf': '2'})
    assert approve(client, make_plan(client, src)).json()['total_moved'] == 1
    refused(client.post('/api/undo', json={'run_id': 'no such run'}), 404, 'run_missing')
    assert (out / 'docs' / 'a.pdf').exists() and (out / 'docs' / 'b.pdf').exists()
    # It was refused before, when only the latest run could be undone.
    assert client.post('/api/undo', json={'run_id': first}).json()['success'] == 1
    assert (src / 'a.pdf').exists() and (out / 'docs' / 'b.pdf').exists()


@pytest.mark.parametrize('kind, number, cause', [
    (OSError, errno.ENOSPC, 'no_space'),
    (PermissionError, errno.EACCES, 'no_permission'),
    (OSError, errno.EIO, 'other'),
], ids=['no_space', 'no_permission', 'other'])
def test_an_undo_record_that_cannot_be_saved_says_why(app, monkeypatch, kind, number, cause):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    plan = make_plan(client, src)

    def refuse(*args, **kwargs):
        raise kind(number, os.strerror(number))
    monkeypatch.setattr(journal, 'start', refuse)
    body = refused(approve(client, plan), 500, 'journal_write_failed')
    assert body['cause'] == cause
    assert body['detail'].startswith(
        'Nothing was moved, because the undo record could not be saved: ')
    assert (src / 'a.pdf').read_text() == '1' and not out.exists()


# A settings folder FrostSweep may not write to. The job slot's lock file is in its runs
# folder, so no job can take the slot. Each says so with its code and cause.
CANNOT_OPEN = {
    'run': 'Nothing was moved, because the undo record could not be saved: ',
    'undo': 'Nothing was put back, because the undo record could not be opened: ',
    'check': 'The undo record could not be opened: ',
    'export': 'No log was exported, because the undo record could not be opened: ',
}


def ask(client, job, src, plan=None):
    if job == 'run':
        return approve(client, plan)
    if job == 'undo':
        return client.post('/api/undo')
    if job == 'check':
        return client.get('/api/undo')  # what Undo would do, as the UI asks on load
    return client.post('/api/export-log', json={'save_path': str(src / 'log.csv')})


@contextlib.contextmanager
def read_only(path):
    """path read-only while the block runs, then writable again. Skips the test where that
    does not stop a write, as for root on Linux."""
    os.chmod(path, stat.S_IREAD)
    try:
        try:
            open(path, 'a+b').close()
        except PermissionError:
            pass
        else:
            pytest.skip("this account may write to a read-only file")
        yield
    finally:
        os.chmod(path, stat.S_IREAD | stat.S_IWRITE)


def test_a_run_whose_undo_record_cannot_be_opened_moves_nothing_and_keeps_its_plan(
        app, tmp_path):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    plan = make_plan(client, src)
    lock = tmp_path / 'runs' / 'lock'  # as a job made it before
    lock.parent.mkdir()
    lock.write_bytes(b'')
    with read_only(lock):
        body = refused(approve(client, plan), 500, 'journal_write_failed')
    assert body['cause'] == 'no_permission'
    assert body['detail'].startswith(CANNOT_OPEN['run'])
    assert (src / 'a.pdf').read_text() == '1' and not out.exists()
    # Once FrostSweep may write there again, the same plan runs.
    assert approve(client, plan).json()['total_moved'] == 1
    assert (out / 'docs' / 'a.pdf').read_text() == '1'


@pytest.mark.parametrize('job', ['undo', 'check', 'export'])
def test_undo_and_export_say_why_the_undo_record_cannot_be_opened(app, tmp_path, job):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    assert approve(client, make_plan(client, src)).json()['total_moved'] == 1
    with read_only(tmp_path / 'runs' / 'lock'):
        body = refused(ask(client, job, src), 500, 'journal_write_failed')
    assert body['cause'] == 'no_permission'
    assert body['detail'].startswith(CANNOT_OPEN[job])
    assert (out / 'docs' / 'a.pdf').read_text() == '1' and not (src / 'a.pdf').exists()
    assert not (src / 'log.csv').exists()
    assert client.get('/api/undo').json()['run']['count'] == 1  # the run is still there to undo
    assert client.post('/api/undo').json()['success'] == 1
    assert (src / 'a.pdf').read_text() == '1'


@pytest.mark.parametrize('job', ['run', 'undo', 'check', 'export'])
def test_a_settings_folder_where_no_runs_folder_can_be_made(app, tmp_path, monkeypatch, job):
    """The runs folder is made when a job first takes the slot. When that is refused, the job
    says why too, and a plan it could not run is kept."""
    src, out, client = app
    put(src, {'a.pdf': '1'})
    plan = make_plan(client, src)
    monkeypatch.setattr(journal, 'os', _Refuses('makedirs', tmp_path / 'runs'))
    body = refused(ask(client, job, src, plan), 500, 'journal_write_failed')
    assert body['cause'] == 'no_permission'
    assert body['detail'].startswith(CANNOT_OPEN[job])
    assert (src / 'a.pdf').read_text() == '1' and not out.exists()
    assert not (tmp_path / 'runs').exists() and not (src / 'log.csv').exists()
    monkeypatch.setattr(journal, 'os', os)
    assert approve(client, plan).json()['total_moved'] == 1


def windows_error(winerror):
    return OSError(None, 'Windows error', None, winerror)


@pytest.mark.parametrize('error, cause', [
    (OSError(errno.ENOSPC, 'No space left on device'), 'no_space'),
    (OSError(errno.EDQUOT, 'Disk quota exceeded'), 'no_space'),
    (PermissionError(errno.EACCES, 'Permission denied'), 'no_permission'),
    (PermissionError(errno.EPERM, 'Operation not permitted'), 'no_permission'),
    (OSError(errno.EROFS, 'Read-only file system'), 'no_permission'),
    (OSError(errno.EIO, 'Input/output error'), 'other'),
    pytest.param(112, 'no_space', marks=windows_only, id='disk-full'),
    pytest.param(39, 'no_space', marks=windows_only, id='handle-disk-full'),
    pytest.param(5, 'no_permission', marks=windows_only, id='access-denied'),
    pytest.param(32, 'other', marks=windows_only, id='open-in-another-program'),
    pytest.param(33, 'other', marks=windows_only, id='locked-by-another-program'),
])
def test_a_failed_write_is_put_down_to_its_cause(error, cause):
    if isinstance(error, int):
        error = windows_error(error)
    assert app_module._write_cause(error) == cause


def test_a_destination_that_cannot_be_used_is_refused_with_its_code(app):
    src, out, client = app
    r = client.put('/api/config', json={'categories': [
        {'name': 'documents', 'extensions': ['.pdf'], 'destination': 'Relative'}]})
    assert 'must be a full path' in refused(r, 400, 'bad_destination')['detail']
    r = client.post('/api/categories', json={
        'name': 'notes', 'extensions': ['.md'], 'destination': 'Relative'})
    assert 'must be a full path' in refused(r, 400, 'bad_destination')['detail']
    app_module._app_config['other_files_location'] = 5  # as a hand-edited file could hold it
    put(src, {'a.pdf': '1'})
    for endpoint in ('preview', 'organize'):
        r = client.post(f'/api/{endpoint}', json={'folder': str(src)})
        assert "'Other Files'" in refused(r, 400, 'bad_destination')['detail']
    assert (src / 'a.pdf').exists()


def test_a_category_name_that_cannot_be_used_is_refused_with_its_code(app):
    src, out, client = app
    r = client.put('/api/config', json={'categories': [
        {'name': 'notes', 'extensions': ['.md']}, {'name': 'Notes', 'extensions': ['.txt']}]})
    body = refused(r, 400, 'bad_category_name')
    assert body['detail'] == "There are two categories named 'Notes'."
    r = client.put('/api/config', json={'categories': [{'name': 'a/b', 'extensions': ['.md']}]})
    refused(r, 400, 'bad_category_name')
    for name in ('documents', '  ', 'other_files', '..'):
        r = client.post('/api/categories', json={'name': name, 'extensions': ['.md']})
        refused(r, 400, 'bad_category_name')
    body = refused(client.delete('/api/categories/other_files'), 400, 'catch_all_category')
    assert body['detail'] == 'Cannot delete the catch-all category.'
    assert sorted(client.get('/api/config').json()['categories']) == [
        'documents', 'image', 'other_files']


def test_an_export_that_cannot_be_made_is_refused_with_its_code(app):
    src, out, client = app
    save = {'save_path': str(src / 'log.csv')}
    refused(client.post('/api/export-log', json=save), 400, 'nothing_to_export')
    put(src, {'a.pdf': '1'})
    assert approve(client, make_plan(client, src)).json()['total_moved'] == 1
    r = client.post('/api/export-log', json={'save_path': str(src / 'missing' / 'log.csv')})
    assert refused(r, 400, 'export_folder_missing')['detail'].startswith(
        'Parent directory does not exist: ')
    r = client.post('/api/export-log', json={'save_path': str(src / 'log.exe')})
    refused(r, 400, 'export_file_type')
    assert client.post('/api/export-log', json=save).json() == {'saved': str(src / 'log.csv')}


@pytest.mark.parametrize('kind, number, status, cause', [
    (PermissionError, errno.EACCES, 403, 'no_permission'),
    (OSError, errno.ENOSPC, 500, 'no_space'),
], ids=['no_permission', 'no_space'])
def test_an_export_that_cannot_be_written_says_why(app, monkeypatch, kind, number, status, cause):
    src, out, client = app
    put(src, {'a.pdf': '1'})
    assert approve(client, make_plan(client, src)).json()['total_moved'] == 1

    def refuse(path, *args, **kwargs):
        raise kind(number, os.strerror(number), path)
    # The export is written by the part that writes the settings.
    monkeypatch.setattr(app_module.cfg, 'open', refuse, raising=False)
    r = client.post('/api/export-log', json={'save_path': str(src / 'log.csv')})
    assert refused(r, status, 'export_failed')['cause'] == cause
    assert not (src / 'log.csv').exists()


def test_a_request_of_the_wrong_shape_is_refused_with_its_code(app):
    src, out, client = app
    r = client.post('/api/preview', json={'folder': str(src), 'dup_strategy': 'Maybe'})
    body = refused(r, 422, 'invalid_request')
    assert [e['loc'][-1] for e in body['detail']] == ['dup_strategy']  # FastAPI's list, as before


def test_a_path_or_method_with_no_endpoint_has_a_code(app):
    src, out, client = app
    assert refused(client.get('/api/nothing-here'), 404, 'not_found')['detail'] == 'Not Found'
    r = client.delete('/api/health')
    assert refused(r, 405, 'method_not_allowed')['detail'] == 'Method Not Allowed'
    assert 'GET' in r.headers['allow']  # the header FastAPI sends is kept


def test_an_unexpected_error_has_a_code_and_keeps_its_details_out_of_the_reply(app, monkeypatch):
    src, out, _ = app

    def broken(*args, **kwargs):
        raise RuntimeError('a detail only the log should hold')
    monkeypatch.setattr(scanner, 'scan_folder', broken)
    client = api_client(raise_server_exceptions=False)
    body = refused(client.post('/api/scan', json={'folder': str(src)}), 500, 'internal_error')
    assert 'a detail only the log should hold' not in body['detail']


def test_any_other_http_error_has_the_general_code():
    reply = app_module._http_error(None, StarletteHTTPException(418, "I'm a teapot"))
    assert reply.status_code == 418
    assert json.loads(reply.body) == {'detail': "I'm a teapot", 'code': 'http_error'}


def test_every_error_main_py_gives_carries_a_known_code():
    """No error leaves without a code, and each code is one this file tests."""
    tree = source_tree('main.py')
    calls = [n for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)]
    assert [ast.unparse(n) for n in calls if n.func.id == 'HTTPException'] == []
    given = set(app_module._STATUS_CODES.values())
    for call in calls:
        if call.func.id in ('ApiError', '_reply'):
            code = call.args[1]
            if isinstance(code, ast.Constant):
                given.add(code.value)
            elif isinstance(code, ast.Call):  # _STATUS_CODES.get(status, 'http_error')
                given.add(code.args[1].value)
    for node in ast.walk(tree):  # code = 'not_a_folder' if ... else 'folder_missing'
        if (isinstance(node, ast.Assign) and isinstance(node.value, ast.IfExp)
                and [getattr(t, 'id', None) for t in node.targets] == ['code']):
            given |= {node.value.body.value, node.value.orelse.value}
    assert given == ERROR_CODES


def all_codes():
    rows = set(organizer._SAYS)
    for node in ast.walk(source_tree('core', 'organizer.py')):
        if isinstance(node, ast.Call) and getattr(node.func, 'id', None) == 'PlanSkip':
            rows |= {k.value.value for k in node.keywords
                     if k.arg == 'code' and isinstance(k.value, ast.Constant)}
    reasons = set(scanner.REASON_CODES.values()) | {'system', scanner.reason_code('anything new')}
    return rows | reasons | ERROR_CODES | WRITE_CAUSES


def test_the_readme_lists_every_code():
    with open(os.path.join(REPO, 'README.md'), encoding='utf-8') as f:
        readme = f.read()
    assert sorted(c for c in all_codes() if f'`{c}`' not in readme) == []


def test_the_docs_name_every_endpoint():
    """The README's table lists each one, and the website's page data counts them, so a new
    endpoint is not left out of either."""
    endpoints = {(method, route.path) for route in app_module.app.routes
                 if isinstance(route, APIRoute) for method in route.methods}
    with open(os.path.join(REPO, 'README.md'), encoding='utf-8') as f:
        table = set(re.findall(r'^\| (GET|PUT|POST|DELETE) \| `(/api/[^`]*)` \|', f.read(), re.M))
    assert table == endpoints
    with open(os.path.join(REPO, 'WEBSITE_PAGE_DATA.md'), encoding='utf-8') as f:
        page = f.read()
    assert f'`{len(endpoints)}` API Endpoints' in page and f'{len(endpoints)} REST endpoints' in page


# --- One version ---

def package_version():
    with open(os.path.join(REPO, 'package.json'), encoding='utf-8') as f:
        return json.load(f)['version']


def test_the_backend_has_the_version_package_json_names():
    from version import VERSION
    assert VERSION == package_version()


def test_health_reports_that_version():
    """A guard: health already answered 2.0.0, from a number main.py held itself."""
    r = api_client().get('/api/health')
    assert r.json() == {'status': 'ok', 'version': package_version()}
    assert app_module.app.openapi()['info']['version'] == package_version()


def test_the_package_build_collects_the_version():
    """PyInstaller finds modules by reading the imports, and package.json is not in the
    packaged backend. So main.py imports version at the top, and version.py holds the number
    itself: it reads no file and imports nothing."""
    assert [n.names[0].name for n in source_tree('main.py').body
            if isinstance(n, ast.ImportFrom) and n.module == 'version'] == ['VERSION']
    body = source_tree('version.py').body
    assert all(isinstance(n, (ast.Assign, ast.Expr)) for n in body)
    [assign] = [n for n in body if isinstance(n, ast.Assign)]
    assert [t.id for t in assign.targets] == ['VERSION'] and isinstance(assign.value, ast.Constant)
