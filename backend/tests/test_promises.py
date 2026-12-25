"""What the README promises about your files, checked through the API on real folders.

Rules for this file:
- Use the app only through its HTTP API, so the code behind it can be rewritten without editing tests.
- Look at the folders and the file contents afterwards. Never trust a returned count alone.
- Box.organize and Box.undo check after every call that no file was lost, changed or copied.

A known defect gets xfail(strict=True) with the task that fixes it. CI then fails as soon as the
fix lands, until the marker is removed.
"""
import csv
import os
import runpy
import sys
from datetime import datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import main as app_module
from tests.client import api_client

def known(tasks):
    return pytest.mark.xfail(strict=True, raises=AssertionError, reason=f'fixed by {tasks}')


class Box:
    """A folder tree in which every file has its own content, so each one can be followed."""

    def __init__(self, root: Path, client: TestClient):
        self.root, self.client = root, client
        self.src, self.out = root / 'src', root / 'sorted'
        self.src.mkdir(parents=True)
        self.written: list[tuple[str, bytes]] = []
        self.plan_id: str | None = None

    def put(self, name, size=0, date=None, content=None):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        data = content or f'{len(self.written)} {name}'.encode().ljust(size, b'.')
        path.write_bytes(data)
        if date:
            seconds = datetime.fromisoformat(date).timestamp()
            os.utime(path, (seconds, seconds))
        self.written.append((name, data))
        return data

    def files(self):
        return {self.rel(p): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}

    def folders(self):
        return {self.rel(p) for p in self.root.rglob('*') if p.is_dir()}

    def dates(self):
        return {p.read_bytes(): int(p.stat().st_mtime) for p in self.root.rglob('*') if p.is_file()}

    def rel(self, path):
        return Path(path).relative_to(self.root).as_posix()

    def places(self):
        """Where each file is now: {name given to put(): current name}."""
        now = {data: name for name, data in self.files().items()}
        return {name: now[data] for name, data in self.written}

    def moved(self):
        return {old: new for old, new in self.places().items() if old != new}

    def check_nothing_lost(self):
        left = list(self.files().values())
        for name, data in self.written:
            assert data in left, f'LOST: the content of {name} is gone'
            left.remove(data)
        assert not left, f'COPIED OR CHANGED: {left}'

    def call(self, path, body=None, method='POST'):
        response = self.client.request(method, path, json=body)
        assert response.status_code == 200, response.text
        return response.json()

    def organize(self, **options):
        result = self.call('/api/organize', {'folder': str(self.src), **options})
        self.check_nothing_lost()
        return result

    def undo(self):
        result = self.call('/api/undo')
        self.check_nothing_lost()
        return result

    def preview(self, **options):
        """The plan as {current name: new name}. run_plan carries it out."""
        plan = self.call('/api/preview', {'folder': str(self.src), **options})
        self.plan_id = plan['plan_id']
        return {self.rel(r['source']): self.rel(r['target']) for r in plan['items']}

    def run_plan(self):
        """Carry out the last plan, the way the Move button does."""
        result = self.call('/api/organize', {'plan_id': self.plan_id})
        self.check_nothing_lost()
        return result

    def save_categories(self, **extensions):
        """Save settings the way the UI does. Each category goes to sorted/<name>."""
        return self.call('/api/config', method='PUT', body={'categories': [
            {'name': name, 'extensions': exts, 'destination': str(self.out / name)}
            for name, exts in {**extensions, 'other_files': []}.items()
        ]})


@pytest.fixture()
def box(tmp_path, monkeypatch):
    settings = tmp_path / 'settings'
    settings.mkdir()
    for name, value in {
        '_config_path': str(settings / 'frostsweep_config.json'),
        '_recent_path': str(settings / 'recent_folders.json'),
        '_app_config': {}, '_recent_folders': [], '_plan': None,
    }.items():
        monkeypatch.setattr(app_module, name, value)
    box = Box(tmp_path.resolve() / 'files', api_client())
    box.save_categories(docs=['.pdf', '.txt'], image=['.jpg'])
    return box


# --- Undo ---

def test_undo_puts_every_file_back(box):
    for name in ['src/a.pdf', 'src/b.jpg', 'src/no_extension', 'src/\u00fcber \u65e5\u672c.txt', 'src/x/a.pdf',
                 'src/x/y/a.pdf', 'src/x/y/c.odd', 'sorted/docs/a.pdf']:
        box.put(name, date='2020-01-10')
    before, dates = box.files(), box.dates()
    box.organize(recursive=True)
    assert len(box.moved()) >= 5
    assert box.dates() == dates
    result = box.undo()
    assert result['failed'] == 0
    assert box.files() == before
    assert box.dates() == dates


def test_undo_keeps_a_newer_file_at_the_old_place(box):
    older = box.put('src/report.pdf')
    box.organize()
    newer = box.put('src/report.pdf')
    result = box.undo()
    assert result['failed'] == 0
    assert len(result['conflicts']) == 1
    assert (box.src / 'report.pdf').read_bytes() == newer
    assert (box.src / 'report (restored).pdf').read_bytes() == older


def test_undo_restores_a_folder_the_user_removed(box):
    box.put('src/x/a.pdf')
    box.organize(recursive=True)
    (box.src / 'x').rmdir()
    box.undo()
    assert box.moved() == {}


def test_undo_twice_does_nothing_the_second_time(box):
    box.put('src/a.pdf')
    box.organize()
    box.undo()
    box.put('sorted/docs/a.pdf')
    assert box.undo()['success'] == 0
    assert box.moved() == {}


# --- Organize never replaces a file ---

def test_files_with_the_same_name_are_all_kept(box):
    names = ['sorted/docs/report.pdf', 'src/report.pdf', 'src/a/report.pdf', 'src/b/report.pdf']
    for name in names:
        box.put(name)
    result = box.organize(recursive=True)
    assert result['errors'] == []
    places = box.places()
    assert places['sorted/docs/report.pdf'] == 'sorted/docs/report.pdf'
    assert {os.path.dirname(p) for p in places.values()} == {'sorted/docs'}


@pytest.mark.skipif(getattr(os, 'geteuid', lambda: 1)() == 0, reason='a read-only folder does not stop root')
def test_a_file_in_use_is_reported_and_not_copied(box):
    box.put('src/locked/open.pdf')
    box.put('src/free.pdf')
    folder = box.src / 'locked'
    if os.name == 'nt':
        hold = open(folder / 'open.pdf', 'rb')  # Windows refuses to move an open file
    else:
        folder.chmod(0o555)  # nothing may leave this folder
    try:
        result = box.organize(recursive=True)
    finally:
        if os.name == 'nt':
            hold.close()
        else:
            folder.chmod(0o755)
    assert [e['file'] for e in result['errors']] == ['open.pdf']
    assert box.moved() == {'src/free.pdf': 'sorted/docs/free.pdf'}
    box.undo()
    assert box.moved() == {}


def test_sorted_files_stay_put_on_the_next_run(box):
    box.out = box.src / 'sorted'
    box.save_categories(docs=['.pdf'])
    box.put('src/a.pdf')
    box.organize(recursive=True)
    after_first_run = box.files()
    box.organize(recursive=True)
    assert box.files() == after_first_run


# --- The plan is the result ---

@pytest.mark.parametrize('run', ['approve the plan', 'organize the folder'])
@pytest.mark.parametrize('names', [
    ['src/a.pdf', 'src/b.jpg', 'src/x/c.txt', 'sorted/docs/a.pdf'],
    ['src/a.pdf', 'src/x/a.pdf', 'src/y/a.pdf'],
    # The second a.pdf must not be promised a_1.pdf, the name of a real file in the same run
    ['src/a.pdf', 'src/x/a_1.pdf', 'src/y/a.pdf'],
], ids=['different names', 'same names', 'a made-up name that is taken'])
def test_preview_and_dry_run_show_what_will_happen(box, names, run):
    for name in names:
        box.put(name)
    plan = box.preview(recursive=True)
    dry = {box.rel(r['original_path']): box.rel(r['new_path'])
           for r in box.organize(recursive=True, dry_run=True)['log_data']}
    if run == 'approve the plan':
        box.run_plan()
    else:
        box.organize(recursive=True)
    assert box.moved() == plan
    assert box.moved() == dry


def test_dry_run_changes_nothing(box):
    box.put('src/first.pdf')
    box.organize()
    box.put('src/second.jpg')
    files, folders = box.files(), box.folders()
    result = box.organize(dry_run=True)
    assert result['log_data']
    assert (box.files(), box.folders()) == (files, folders)
    box.undo()  # still undoes the real run
    assert box.moved() == {}


# --- Only what was asked for ---

@pytest.mark.parametrize('filters, expected', [
    ({'min_size_mb': 0.001}, 'big.pdf'),
    ({'max_size_mb': 0.001}, 'old.pdf new.jpg'),
    ({'after_date': '2022-01-01'}, 'new.jpg'),
    ({'before_date': '2022-01-01'}, 'big.pdf old.pdf'),
    ({'ext_whitelist': ['JPG']}, 'new.jpg'),
    ({'ext_blacklist': ['.jpg']}, 'big.pdf old.pdf'),
    ({'ext_whitelist': ['.pdf'], 'max_size_mb': 0.001}, 'old.pdf'),
], ids=str)
def test_filters_decide_what_moves(box, filters, expected):
    box.put('src/big.pdf', size=3000, date='2020-01-10')
    box.put('src/old.pdf', date='2020-01-10')
    box.put('src/new.jpg', date='2024-06-01')
    expected = {f'src/{name}' for name in expected.split()}
    assert set(box.preview(filters=filters)) == expected
    box.organize(filters=filters)
    assert set(box.moved()) == expected


@pytest.mark.parametrize('recursive', [False, True])
def test_subfolders_are_touched_only_when_asked(box, recursive):
    box.put('src/top.pdf')
    box.put('src/x/deep.pdf')
    expected = {'src/top.pdf', 'src/x/deep.pdf'} if recursive else {'src/top.pdf'}
    assert set(box.preview(recursive=recursive)) == expected
    box.organize(recursive=recursive)
    assert set(box.moved()) == expected


def test_skip_duplicates_leaves_the_second_file(box):
    box.put('src/a.pdf', content=b'same')
    box.put('src/x/a.pdf', content=b'same')
    options = {'recursive': True, 'dup_strategy': 'Skip duplicates'}
    assert len(box.preview(**options)) == 1
    box.organize(**options)
    assert len([name for name in box.files() if name.startswith('src/')]) == 1


def test_extension_case_does_not_matter(box):
    box.save_categories(photos=['.JPG'])
    box.put('src/a.jpg')
    box.put('src/B.JPG')
    box.organize()
    assert box.moved() == {'src/a.jpg': 'sorted/photos/a.jpg', 'src/B.JPG': 'sorted/photos/B.JPG'}


@pytest.mark.parametrize('route', ['/api/scan', '/api/preview', '/api/organize', '/api/duplicates'])
def test_a_missing_folder_is_refused(box, route):
    response = box.client.post(route, json={'folder': str(box.root / 'missing')})
    assert response.status_code == 400


@pytest.mark.skipif(os.name != 'nt', reason='the system folder can be faked only on Windows')
@pytest.mark.parametrize('route', ['/api/scan', '/api/preview', '/api/organize', '/api/duplicates'])
def test_folders_inside_windows_are_refused(box, monkeypatch, route):
    box.put('Windows/System32/config/a.pdf')
    monkeypatch.setenv('SYSTEMROOT', str(box.root / 'Windows'))
    response = box.client.post(route, json={'folder': str(box.root / 'Windows/System32/config')})
    assert response.status_code == 403
    assert box.moved() == {}


# --- Scan, settings, export, duplicates ---

def test_scan_counts_what_is_there(box):
    size = len(box.put('src/a.pdf') + box.put('src/b.pdf') + box.put('src/c.jpg'))
    box.put('src/x/not_counted.pdf')
    stats = box.call('/api/scan', {'folder': str(box.src)})['stats']
    assert (stats['total_files'], stats['total_size_bytes']) == (3, size)
    assert {name: group['count'] for name, group in stats['breakdown'].items()} == {'docs': 2, 'image': 1}


@pytest.mark.parametrize('save', ['settings page', 'add category'])
def test_saved_rules_are_used_and_survive_a_restart(box, save):
    if save == 'settings page':
        saved = box.save_categories(docs=['.pdf'], models=['stl'])
    else:
        saved = box.call('/api/categories', {
            'name': 'models', 'extensions': ['stl'], 'destination': str(box.out / 'models')})
    assert box.call('/api/config', method='GET') == saved
    assert app_module.cfg.load_config(app_module._config_path)['models'] == ['.stl']
    box.put('src/part.stl')
    box.organize()
    assert box.moved() == {'src/part.stl': 'sorted/models/part.stl'}


def test_exported_log_lists_every_move(box, tmp_path):
    box.put('src/a.pdf')
    box.put('src/b.jpg')
    box.organize()
    path = tmp_path / 'log.csv'
    box.call('/api/export-log', {'save_path': str(path)})
    with open(path, newline='') as f:
        rows = {box.rel(r['original_path']): box.rel(r['new_path']) for r in csv.DictReader(f)}
    assert rows == box.moved()


def test_duplicates_compare_whole_files(box):
    start = b'x' * 200_000
    box.put('src/one.txt', content=start + b'1')
    box.put('src/two.txt', content=start + b'2')
    box.put('src/three.txt', content=start + b'2')
    groups = box.call('/api/duplicates', {'folder': str(box.src)})['content_duplicates'].values()
    assert [sorted(os.path.basename(p) for p in g) for g in groups] == [['three.txt', 'two.txt']]


# --- Only this computer, only our own page ---

def test_other_websites_cannot_read_the_api(box):
    response = box.client.get('/api/config', headers={'Origin': 'https://example.com'})
    assert 'access-control-allow-origin' not in response.headers


def test_backend_listens_locally_and_uses_the_given_settings_folder(tmp_path, monkeypatch):
    import uvicorn
    started = {}

    def run(server):
        started.update(host=server.config.host, port=server.config.port)
        server.started = True
    monkeypatch.setattr(uvicorn.Server, 'run', run)
    monkeypatch.setattr(sys, 'argv', ['main.py', '--port', '12345', '--config-dir', str(tmp_path)])
    state = runpy.run_path(app_module.__file__, run_name='__main__')
    assert started == {'host': '127.0.0.1', 'port': 12345}
    assert Path(state['_config_path']).parent == tmp_path
